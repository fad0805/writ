"""Hashtag follow behavior across REST, timelines, and Mastodon API."""

import secrets

from app.db.database import get_session
from app.models import MastodonAccessToken, MastodonApp, Tag, User
from app.utils.content_parser import process_local_post


def _create_post(client, cookie, content, visibility="public"):
    r = client.post(
        "/api/posts",
        data={"content": content, "visibility": visibility},
        cookies=cookie,
    )
    assert r.status_code == 200, r.text
    return r.json()


def _follow_tag(client, cookie, tag, target_type="post"):
    return client.post(
        f"/api/tags/{tag}/follow?target_type={target_type}",
        cookies=cookie,
    )


def _unfollow_tag(client, cookie, tag, target_type="post"):
    return client.post(
        f"/api/tags/{tag}/unfollow?target_type={target_type}",
        cookies=cookie,
    )


def _tag_ids(resp):
    return {p["id"] for p in resp.get("posts", [])}


def _masto_headers(user):
    token = secrets.token_urlsafe(24)
    with get_session() as s:
        app = s.query(MastodonApp).first()
        if not app:
            app = MastodonApp(
                client_name="tag-test-app",
                client_id=secrets.token_urlsafe(24),
                client_secret=secrets.token_urlsafe(24),
            )
            s.add(app)
            s.flush()
        s.add(MastodonAccessToken(
            access_token=token,
            app_id=app.id,
            user_id=user.id,
            scopes="read write",
        ))
        s.commit()
    return {"Authorization": f"Bearer {token}"}


def test_follow_and_unfollow_tag(client, auth_cookie):
    alice, cookie = auth_cookie("alice")
    _create_post(client, cookie, "<p>hello #Writ</p>")

    r = _follow_tag(client, cookie, "writ")
    assert r.status_code == 200
    assert r.json()["following"] is True
    assert r.json()["tag"]["name_raw"] == "writ"

    r = client.get("/api/tags/followed", cookies=cookie)
    assert r.status_code == 200
    tags = r.json()["tags"]
    assert [t["name_raw"] for t in tags] == ["writ"]
    assert tags[0]["following"] is True

    # Idempotent follow does not create duplicates.
    assert _follow_tag(client, cookie, "writ").status_code == 200
    r = client.get("/api/tags/followed", cookies=cookie)
    assert len(r.json()["tags"]) == 1

    r = _unfollow_tag(client, cookie, "writ")
    assert r.status_code == 200
    assert r.json()["following"] is False
    r = client.get("/api/tags/followed", cookies=cookie)
    assert r.json()["tags"] == []


def test_follow_nonexistent_tag_creates_it(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    r = _follow_tag(client, cookie, "brandnew")
    assert r.status_code == 200
    assert r.json()["following"] is True
    assert r.json()["tag"]["name_raw"] == "brandnew"

    r = client.get("/api/tags/brandnew", cookies=cookie)
    assert r.status_code == 200
    data = r.json()
    assert data["total"] == 0
    assert data["posts"] == []
    assert data["is_following"] is True

    r = client.get("/api/tags/followed", cookies=cookie)
    assert "brandnew" in [t["name_raw"] for t in r.json()["tags"]]

    with get_session() as s:
        assert s.query(Tag).filter_by(name="brandnew").first() is not None


def test_unknown_tag_page_is_followable(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    r = client.get("/api/tags/nevertagged", cookies=cookie)
    assert r.status_code == 200
    data = r.json()
    assert data["tag"]["name_raw"] == "nevertagged"
    assert data["tag"]["following"] is False
    assert data["total"] == 0


def test_tag_page_lists_only_public_posts(client, auth_cookie):
    alice, cookie = auth_cookie("alice")
    public = _create_post(client, cookie, "<p>public #writ</p>", visibility="public")
    _private = _create_post(client, cookie, "<p>private #writ</p>", visibility="followers")
    _untagged = _create_post(client, cookie, "<p>public no tag</p>", visibility="public")

    r = client.get("/api/tags/writ")
    assert r.status_code == 200
    data = r.json()
    ids = _tag_ids(data)
    assert ids == {public["id"]}
    assert data["total"] == 1
    assert data["tag"]["name_raw"] == "writ"
    assert data["is_following"] is False


def test_tag_page_author_filter(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    bob, bob_cookie = auth_cookie("bob")
    a_post = _create_post(client, alice_cookie, "<p>alice #writ</p>")
    _b_post = _create_post(client, bob_cookie, "<p>bob #writ</p>")

    r = client.get("/api/tags/writ?author=alice")
    assert r.status_code == 200
    assert _tag_ids(r.json()) == {a_post["id"]}
    assert r.json()["total"] == 1


def test_home_timeline_includes_followed_tag_public_posts(
        client, auth_cookie, make_follow):
    alice, alice_cookie = auth_cookie("alice")
    bob, bob_cookie = auth_cookie("bob")

    public = _create_post(client, alice_cookie, "<p>public #writ</p>")
    private = _create_post(client, alice_cookie, "<p>private #writ</p>", visibility="followers")

    # Bob does not follow alice, so nothing from her appears yet.
    r = client.get("/api/timeline/home", cookies=bob_cookie)
    assert r.status_code == 200
    assert public["id"] not in _tag_ids(r.json())

    _follow_tag(client, bob_cookie, "writ")

    r = client.get("/api/timeline/home", cookies=bob_cookie)
    assert r.status_code == 200
    ids = _tag_ids(r.json())
    assert public["id"] in ids
    # Following a tag must never expose non-public posts.
    assert private["id"] not in ids


def test_home_timeline_includes_followed_tag_reply(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    bob, bob_cookie = auth_cookie("bob")
    carol, carol_cookie = auth_cookie("carol")

    parent = _create_post(client, alice_cookie, "<p>parent post</p>")
    reply = _create_post(
        client, carol_cookie,
        f'<p>reply with #writ</p>',
    )
    # Turn the new post into a reply to alice's parent.
    with get_session() as s:
        from app.models import Post

        p = s.query(Post).filter_by(id=reply["id"]).first()
        p.in_reply_to_id = parent["id"]
        s.commit()

    _follow_tag(client, bob_cookie, "writ")
    r = client.get("/api/timeline/home", cookies=bob_cookie)
    assert r.status_code == 200
    assert reply["id"] in _tag_ids(r.json())


def test_social_timeline_includes_followed_tag_remote_post(client, auth_cookie):
    from app.models import Post

    bob, bob_cookie = auth_cookie("bob")
    remote_author = User(
        username="remoteone",
        display_name="remoteone",
        email="remoteone@test.local",
        password_hash="x",
        private_key="x",
        public_key="x",
        is_remote=True,
        remote_url="https://remote.example/users/remoteone",
    )
    with get_session() as s:
        s.add(remote_author)
        s.commit()
        s.refresh(remote_author)
        tagged = Post(
            author_id=remote_author.id,
            content="<p>remote #writ</p>",
            visibility="public",
            number="r1",
            ap_id="https://remote.example/posts/1",
        )
        untagged = Post(
            author_id=remote_author.id,
            content="<p>remote no tag</p>",
            visibility="public",
            number="r2",
            ap_id="https://remote.example/posts/2",
        )
        s.add_all([tagged, untagged])
        s.commit()
        s.refresh(tagged)
        s.refresh(untagged)
        from app.utils.post import _sync_post_tags

        _sync_post_tags(tagged, s)
        s.commit()
        tagged_id = tagged.id
        untagged_id = untagged.id

    _follow_tag(client, bob_cookie, "writ")
    r = client.get("/api/timeline/social", cookies=bob_cookie)
    assert r.status_code == 200
    ids = _tag_ids(r.json())
    assert tagged_id in ids
    assert untagged_id not in ids


def test_mastodon_followed_tags_and_home_timeline(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    bob, bob_cookie = auth_cookie("bob")
    post = _create_post(client, alice_cookie, "<p>fediverse #writ</p>")

    _follow_tag(client, bob_cookie, "writ")
    headers = _masto_headers(bob)

    r = client.get("/api/v1/followed_tags", headers=headers)
    assert r.status_code == 200
    names = [t["name"] for t in r.json()]
    assert "writ" in names

    r = client.get("/api/v1/tags/writ", headers=headers)
    assert r.status_code == 200
    assert r.json()["following"] is True

    r = client.get("/api/v1/timelines/home", headers=headers)
    assert r.status_code == 200
    assert str(post["id"]) in {s["id"] for s in r.json()}


def test_mastodon_tag_follow_endpoints(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    _create_post(client, alice_cookie, "<p>mastodon #writ</p>")
    bob, _ = auth_cookie("bob")
    headers = _masto_headers(bob)

    r = client.post("/api/v1/tags/writ/follow", headers=headers)
    assert r.status_code == 200
    assert r.json()["following"] is True

    r = client.get("/api/v1/followed_tags", headers=headers)
    assert "writ" in [t["name"] for t in r.json()]

    r = client.post("/api/v1/tags/writ/unfollow", headers=headers)
    assert r.status_code == 200
    assert r.json()["following"] is False

    r = client.get("/api/v1/followed_tags", headers=headers)
    assert r.json() == []


def test_local_post_content_links_hashtag_to_tag_page():
    html = process_local_post("hello #writ")
    assert 'href="/tags/writ"' in html
    assert 'href="/explore?q=' not in html
