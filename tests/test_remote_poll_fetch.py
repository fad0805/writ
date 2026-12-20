"""Remote poll (ActivityPub Question) parsing tests."""

import app.core.activitypub._fetch_post as fetch_post
import app.core.activitypub._inbound_interactions as inbound
from app.db.database import get_session
from app.models import Post, User

ACTOR_URL = "https://remote.example/users/poller"
POST_URL = "https://remote.example/notes/poll1"


def _make_remote_user(make_user, username="poller"):
    user = make_user(username)
    with get_session() as s:
        row = s.query(User).filter_by(id=user.id).first()
        row.is_remote = True
        row.remote_url = ACTOR_URL
        row.username = f"{username}@remote.example"
        s.commit()
    return user


def _question(**overrides):
    obj = {
        "id": POST_URL,
        "type": "Question",
        "attributedTo": ACTOR_URL,
        "content": "친구랑 의견이 갈렸다요",
        "to": ["https://www.w3.org/ns/activitystreams#Public"],
        "cc": [f"{ACTOR_URL}/followers"],
        "endTime": "2027-01-01T00:00:00Z",
        "oneOf": [
            {"type": "Note", "name": "Option A", "replies": {"type": "Collection", "totalItems": 4}},
            {"type": "Note", "name": "Option B", "replies": {"type": "Collection", "totalItems": 6}},
        ],
    }
    obj.update(overrides)
    return obj


class _FakeResponse:
    status_code = 200

    def __init__(self, data):
        self._data = data

    def json(self):
        return self._data


def test_fetch_remote_question_stores_poll(make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    monkeypatch.setattr(fetch_post, "validated_get", lambda url, **kw: _FakeResponse(_question()))
    monkeypatch.setattr(fetch_post, "_resolve_actor", lambda url, **kw: remote)

    signer = make_user("local_signer")
    with get_session() as s:
        post = fetch_post._fetch_remote_post(POST_URL, signer, s)
        s.commit()
        assert post is not None
        assert post.poll_data == {
            "options": [
                {"text": "Option A", "votes_count": 4},
                {"text": "Option B", "votes_count": 6},
            ],
            "expires_at": "2027-01-01T00:00:00Z",
        }


def test_fetch_remote_question_backfills_existing_poll(make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    with get_session() as s:
        post = Post(
            author_id=remote.id,
            content="old",
            summary="",
            visibility="public",
            ap_id=POST_URL,
        )
        s.add(post)
        s.commit()
        post_id = post.id

    obj = _question(oneOf=[
        {"type": "Note", "name": "Option A", "replies": {"type": "Collection", "totalItems": 5}},
        {"type": "Note", "name": "Option B", "replies": {"type": "Collection", "totalItems": 6}},
    ])
    monkeypatch.setattr(fetch_post, "validated_get", lambda url, **kw: _FakeResponse(obj))
    monkeypatch.setattr(fetch_post, "_resolve_actor", lambda url, **kw: remote)

    signer = make_user("local_signer")
    with get_session() as s:
        post = fetch_post._fetch_remote_post(POST_URL, signer, s)
        s.commit()
        assert post is not None and post.id == post_id
        assert post.poll_data["options"][0] == {"text": "Option A", "votes_count": 5}
        assert post.poll_data["options"][1] == {"text": "Option B", "votes_count": 6}


def test_fetch_remote_question_restores_deleted_post(make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    with get_session() as s:
        post = Post(
            author_id=remote.id,
            content="",
            summary="",
            visibility="public",
            ap_id=POST_URL,
            is_deleted=True,
        )
        s.add(post)
        s.commit()
        post_id = post.id

    monkeypatch.setattr(fetch_post, "validated_get", lambda url, **kw: _FakeResponse(_question()))
    monkeypatch.setattr(fetch_post, "_resolve_actor", lambda url, **kw: remote)

    signer = make_user("local_signer")
    with get_session() as s:
        post = fetch_post._fetch_remote_post(POST_URL, signer, s, refresh_existing=False)
        s.commit()
        assert post is not None and post.id == post_id
        assert post.is_deleted is False
        assert "친구랑" in post.content
        assert post.poll_data is not None
        assert [o["text"] for o in post.poll_data["options"]] == ["Option A", "Option B"]


def test_handle_update_backfills_poll_data(make_user):
    remote = _make_remote_user(make_user)
    with get_session() as s:
        post = Post(
            author_id=remote.id,
            content="old",
            summary="",
            visibility="public",
            ap_id=POST_URL,
        )
        s.add(post)
        s.commit()
        post_id = post.id

    status, _ = inbound._handle_update({
        "id": f"{POST_URL}/update",
        "type": "Update",
        "actor": ACTOR_URL,
        "object": _question(),
    })
    assert status == 200
    with get_session() as s:
        post = s.query(Post).get(post_id)
        assert post.poll_data is not None
        assert [o["text"] for o in post.poll_data["options"]] == ["Option A", "Option B"]
        assert post.poll_data["expires_at"] == "2027-01-01T00:00:00Z"


def test_fetch_post_endpoint_accepts_question(client, auth_cookie, monkeypatch):
    _user, cookie = auth_cookie("fetcher")
    import app.routes.api._resolve as resolve

    question = _question()
    captured = {}

    monkeypatch.setattr(resolve, "_ap_fetch", lambda url, user: question)

    def _fake_save(obj, user):
        captured["obj"] = obj
        return {"id": 1, "poll_data": {"options": [{"text": "Option A", "votes_count": 4}]}}

    monkeypatch.setattr(resolve, "_fetch_and_save_ap_object", _fake_save)

    r = client.post(
        "/api/fetch-post",
        data={"url": "https://remote.example/notes/poll1"},
        cookies=cookie,
    )
    assert r.status_code == 200
    assert captured["obj"]["type"] == "Question"
    assert r.json()["poll_data"]["options"][0]["text"] == "Option A"
