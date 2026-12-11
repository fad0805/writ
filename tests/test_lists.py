"""Private user list tests (native API + Mastodon-compatible API)."""
import secrets

from app.db.database import get_session
from app.models import MastodonAccessToken, MastodonApp, Notification, Post, User
from app.utils.user_content import purge_user_content


def _mastodon_headers(user, scopes="read:lists write:lists read:statuses"):
    token = secrets.token_urlsafe(24)
    with get_session() as s:
        app = s.query(MastodonApp).first()
        if not app:
            app = MastodonApp(client_name="test-app", client_id="test-cid", client_secret="test-secret")
            s.add(app)
            s.flush()
        s.add(MastodonAccessToken(
            access_token=token,
            app_id=app.id,
            user_id=user.id,
            scopes=scopes,
        ))
        s.commit()
    return {"Authorization": f"Bearer {token}"}


def _native_headers(cookies):
    return cookies


def _create_list(client, cookies, title="테스트 리스트"):
    r = client.post("/api/lists", json={"title": title}, cookies=cookies)
    assert r.status_code == 200, r.text
    return r.json()["list"]


def _add_members(client, cookies, list_id, user_ids):
    r = client.post(
        f"/api/lists/{list_id}/members",
        json={"user_ids": user_ids},
        cookies=cookies,
    )
    assert r.status_code == 200, r.text
    return r.json()


def _make_boost(author, original, number="boost-1"):
    with get_session() as s:
        post = Post(
            author_id=author.id,
            content="",
            visibility="public",
            number=number,
            ap_id=f"http://localhost:3000/@x/{number}",
            boost_of_id=original.id,
        )
        s.add(post)
        s.commit()
        s.refresh(post)
        return post


def _timeline_ids(client, cookies, list_id, **params):
    r = client.get(f"/api/timeline/list/{list_id}", cookies=cookies, params=params)
    assert r.status_code == 200, r.text
    return [p["id"] for p in r.json()["posts"]]


def test_native_list_membership_and_no_notification(client, make_user, make_post, auth_cookie):
    _owner, cookies = auth_cookie("owner")
    alice = make_user("alice")
    lst = _create_list(client, cookies)

    _add_members(client, cookies, lst["id"], [alice.id])

    r = client.get(f"/api/lists/{lst['id']}/members", cookies=cookies)
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 1
    assert body["users"][0]["id"] == alice.id
    assert body["users"][0]["show_boosts"] is True

    # 리스트 추가는 상대방 알림을 만들지 않는다.
    with get_session() as s:
        assert s.query(Notification).filter_by(user_id=alice.id).count() == 0

    # member_id로 내 리스트에 포함됐는지 알 수 있다.
    r = client.get(f"/api/lists?member_id={alice.id}", cookies=cookies)
    assert r.status_code == 200
    assert r.json()["lists"][0]["contains_member"] is True

    r = client.post(
        f"/api/lists/{lst['id']}/members/remove",
        json={"user_ids": [alice.id]},
        cookies=cookies,
    )
    assert r.status_code == 200
    r = client.get(f"/api/lists/{lst['id']}/members", cookies=cookies)
    assert r.json()["total"] == 0


def test_list_timeline_members_visibility_and_replies(
    client, make_user, make_post, make_follow, auth_cookie
):
    owner, cookies = auth_cookie("owner")
    bob = make_user("bob")
    carol = make_user("carol")
    dave = make_user("dave")
    make_follow(owner, bob)

    lst = _create_list(client, cookies)
    _add_members(client, cookies, lst["id"], [bob.id, carol.id])

    bob_public = make_post(bob, content="<p>bob public</p>")
    bob_followers = make_post(bob, content="<p>bob followers</p>", visibility="followers")
    carol_public = make_post(carol, content="<p>carol public</p>")
    carol_followers = make_post(carol, content="<p>carol followers</p>", visibility="followers")
    dave_public = make_post(dave, content="<p>dave public</p>")
    dm = make_post(bob, content="<p>bob dm</p>", visibility="mention", mentioned_user_ids=[owner.id])
    make_post(bob, content="<p>bob reply to dave</p>", parent=dave_public)

    ids = set(_timeline_ids(client, cookies, lst["id"]))
    assert bob_public.id in ids
    assert carol_public.id in ids
    assert bob_followers.id in ids  # owner follows bob
    assert carol_followers.id not in ids  # owner does not follow carol
    assert dave_public.id not in ids
    assert dm.id not in ids

    # 답글은 부모가 리스트 멤버일 때만 노출된다.
    bob_reply_to_carol = make_post(bob, content="<p>bob reply to carol</p>", parent=carol_public)
    ids = set(_timeline_ids(client, cookies, lst["id"]))
    assert bob_reply_to_carol.id in ids


def test_show_boosts_per_member(client, make_user, make_post, make_follow, auth_cookie):
    owner, cookies = auth_cookie("owner")
    bob = make_user("bob")
    dave = make_user("dave")
    make_follow(owner, dave)
    lst = _create_list(client, cookies)
    _add_members(client, cookies, lst["id"], [bob.id])

    # 원글 작성자(dave)는 리스트 멤버가 아니지만 owner가 팔로우 중이므로
    # 부스트 원글의 followers 공개 글도 보여야 한다.
    original = make_post(dave, content="<p>dave</p>", visibility="followers")
    boost = _make_boost(bob, original)

    ids = set(_timeline_ids(client, cookies, lst["id"]))
    assert boost.id in ids

    r = client.post(
        f"/api/lists/{lst['id']}/members/{bob.id}/boosts",
        json={"show_boosts": False},
        cookies=cookies,
    )
    assert r.status_code == 200
    assert r.json()["show_boosts"] is False

    ids = set(_timeline_ids(client, cookies, lst["id"]))
    assert boost.id not in ids
    # 원글 자체는 여전히 리스트 멤버가 아니므로 나오지 않는다.
    assert original.id not in ids


def test_remote_account_must_already_exist(client, make_user, auth_cookie):
    _owner, cookies = auth_cookie("owner")
    remote = make_user("remote_user")
    with get_session() as s:
        user = s.query(User).filter_by(id=remote.id).first()
        user.is_remote = True
        user.remote_url = "https://remote.example/users/remote_user"
        s.commit()

    lst = _create_list(client, cookies)
    _add_members(client, cookies, lst["id"], [remote.id])
    r = client.get(f"/api/lists/{lst['id']}/members", cookies=cookies)
    assert r.json()["total"] == 1

    r = client.post(
        f"/api/lists/{lst['id']}/members",
        json={"user_ids": [999999]},
        cookies=cookies,
    )
    assert r.status_code == 404


def test_mastodon_lists_api_scope_and_ownership(client, make_user, make_post, auth_cookie):
    owner, _cookies = auth_cookie("owner")
    other, _ = auth_cookie("other")
    bob = make_user("bob")
    post = make_post(bob, content="<p>bob</p>")
    headers = _mastodon_headers(owner)

    r = client.post("/api/v1/lists", json={"title": "Mastodon list"}, headers=headers)
    assert r.status_code == 200, r.text
    list_id = r.json()["id"]
    assert isinstance(list_id, str)

    r = client.post(
        f"/api/v1/lists/{list_id}/accounts",
        data={"account_ids[]": [str(bob.id)]},
        headers=headers,
    )
    assert r.status_code == 200, r.text

    r = client.get(f"/api/v1/lists/{list_id}/accounts", headers=headers)
    assert r.status_code == 200
    assert [a["id"] for a in r.json()] == [str(bob.id)]

    r = client.get(f"/api/v1/timelines/list/{list_id}", headers=headers)
    assert r.status_code == 200
    assert post.id in [int(s["id"]) for s in r.json()]

    # 다른 사용자의 리스트는 404.
    other_headers = _mastodon_headers(other)
    r = client.get(f"/api/v1/lists/{list_id}", headers=other_headers)
    assert r.status_code == 404
    r = client.get(f"/api/v1/timelines/list/{list_id}", headers=other_headers)
    assert r.status_code == 404

    # read:lists 토큰은 쓰기 불가.
    read_headers = _mastodon_headers(owner, scopes="read:lists")
    r = client.post("/api/v1/lists", json={"title": "nope"}, headers=read_headers)
    assert r.status_code == 403

    r = client.delete(f"/api/v1/lists/{list_id}", headers=headers)
    assert r.status_code == 200
    r = client.get("/api/v1/lists", headers=headers)
    assert r.json() == []


def test_purge_user_content_removes_lists_and_memberships(client, make_user, auth_cookie):
    owner, _ = auth_cookie("owner")
    member = make_user("member")

    with get_session() as s:
        from app.models import UserList, UserListMember
        own_list = UserList(user_id=owner.id, title="mine")
        other_list = UserList(user_id=member.id, title="member's")
        s.add_all([own_list, other_list])
        s.flush()
        s.add_all([
            UserListMember(list_id=own_list.id, member_id=member.id),
            UserListMember(list_id=other_list.id, member_id=owner.id),
        ])
        s.commit()
        own_list_id = own_list.id
        other_list_id = other_list.id

    with get_session() as s:
        purge_user_content(s, owner.id)
        s.commit()

    with get_session() as s:
        from app.models import UserList, UserListMember
        assert s.query(UserList).filter_by(id=own_list_id).first() is None
        assert s.query(UserListMember).filter_by(list_id=other_list_id, member_id=owner.id).first() is None
        assert s.query(UserList).filter_by(id=other_list_id).first() is not None


def test_list_stream_endpoint_requires_owned_list(client, auth_cookie):
    _owner, cookies = auth_cookie("owner")
    _other, other_cookies = auth_cookie("other")
    lst = _create_list(client, cookies)

    r = client.get("/api/timeline/stream?type=list", cookies=cookies)
    assert r.status_code == 400

    r = client.get(
        f"/api/timeline/stream?type=list&list_id={lst['id']}",
        cookies=other_cookies,
    )
    assert r.status_code == 404
