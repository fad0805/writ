"""멘션된 서버 미등록 리모트 사용자 해석 테스트.

로컬 작성 경로(resolve_handles_to_ids)와 리모트 inbound Create 경로 모두에서
DB에 없는 멘션 대상 액터를 서버에 들이는지 확인한다.
"""

from app.core.activitypub import _inbound_create
from app.db import mention_resolver
from app.db.database import get_session
from app.models import Post, User


def _make_remote_author(make_user):
    author = make_user("remoteauthor")
    with get_session() as s:
        u = s.query(User).get(author.id)
        u.username = "remoteauthor@remote.test"
        u.is_remote = True
        u.remote_url = "https://remote.test/users/remoteauthor"
        u.inbox_url = "https://remote.test/users/remoteauthor/inbox"
        s.commit()
        s.refresh(u)
        return u


def _create_remote_user(username: str, remote_url: str) -> User:
    with get_session() as s:
        u = User(
            username=username,
            display_name=username,
            email=f"remote-{username}@remote.placeholder.invalid",
            password_hash="remote_user",
            private_key="remote-private",
            public_key="remote-public",
            is_remote=True,
            remote_url=remote_url,
            inbox_url=f"{remote_url}/inbox",
        )
        s.add(u)
        s.commit()
        s.refresh(u)
        return u


def _clear_resolution_cache():
    mention_resolver._RESOLUTION_CACHE.clear()


def test_local_handle_resolves_unregistered_remote_user(make_user, monkeypatch):
    _clear_resolution_cache()
    actor_url = "https://remote.test/users/newbie"
    created = []

    def fake_resolve_actor(url, **kwargs):
        if created:
            return created[0]
        user = _create_remote_user("newbie@remote.test", actor_url)
        created.append(user)
        return user

    monkeypatch.setattr(mention_resolver, "_webfinger_actor_url", lambda clean, domain: actor_url)
    monkeypatch.setattr(mention_resolver, "_resolve_actor", fake_resolve_actor)
    monkeypatch.setattr(mention_resolver, "_federation_allowed", lambda domain, session=None: True)

    ids = mention_resolver.resolve_handles_to_ids(["@newbie@remote.test"])
    assert len(ids) == 1
    with get_session() as s:
        user = s.query(User).get(ids[0])
        assert user.is_remote is True
        assert user.remote_url == actor_url
    _clear_resolution_cache()


def test_inbound_remote_mention_href_imports_unknown_actor(make_user, monkeypatch):
    _clear_resolution_cache()
    author = _make_remote_author(make_user)
    actor_url = "https://remote.test/users/mentioned"
    created = []

    def fake_resolve_actor(url, **kwargs):
        if created:
            return created[0]
        user = _create_remote_user("mentioned@remote.test", actor_url)
        created.append(user)
        return user

    monkeypatch.setattr(_inbound_create, "_resolve_actor", lambda *a, **k: author)
    monkeypatch.setattr(mention_resolver, "_resolve_actor", fake_resolve_actor)
    monkeypatch.setattr(mention_resolver, "_federation_allowed", lambda domain, session=None: True)
    monkeypatch.setattr(_inbound_create, "broadcast_post", lambda *a, **k: None)
    monkeypatch.setattr(_inbound_create, "_broadcast_emoji_list", lambda *a, **k: [])

    status, _ = _inbound_create._handle_create(
        {
            "type": "Create",
            "actor": author.remote_url,
            "object": {
                "id": "https://remote.test/notes/mentioned-href",
                "type": "Note",
                "attributedTo": author.remote_url,
                "content": '<p>hello <a href="https://remote.test/@mentioned" class="mention">@mentioned</a></p>',
                "to": ["https://www.w3.org/ns/activitystreams#Public"],
                "tag": [
                    {
                        "type": "Mention",
                        "name": "@mentioned@remote.test",
                        "href": actor_url,
                    }
                ],
            },
        }
    )
    assert status == 200

    with get_session() as s:
        post = s.query(Post).filter_by(ap_id="https://remote.test/notes/mentioned-href").one()
        mentioned = s.query(User).filter_by(remote_url=actor_url).one()
        assert mentioned.id in post.mentioned_user_ids
    _clear_resolution_cache()


def test_inbound_remote_mention_handle_without_href_imports_actor(make_user, monkeypatch):
    _clear_resolution_cache()
    author = _make_remote_author(make_user)
    actor_url = "https://remote.test/users/nameonly"
    created = []

    def fake_resolve_actor(url, **kwargs):
        if created:
            return created[0]
        user = _create_remote_user("nameonly@remote.test", actor_url)
        created.append(user)
        return user

    monkeypatch.setattr(_inbound_create, "_resolve_actor", lambda *a, **k: author)
    monkeypatch.setattr(mention_resolver, "_webfinger_actor_url", lambda clean, domain: None)
    monkeypatch.setattr(mention_resolver, "_resolve_actor", fake_resolve_actor)
    monkeypatch.setattr(mention_resolver, "_federation_allowed", lambda domain, session=None: True)
    monkeypatch.setattr(_inbound_create, "broadcast_post", lambda *a, **k: None)
    monkeypatch.setattr(_inbound_create, "_broadcast_emoji_list", lambda *a, **k: [])

    status, _ = _inbound_create._handle_create(
        {
            "type": "Create",
            "actor": author.remote_url,
            "object": {
                "id": "https://remote.test/notes/mentioned-handle",
                "type": "Note",
                "attributedTo": author.remote_url,
                "content": "<p>hi @nameonly@remote.test</p>",
                "to": ["https://www.w3.org/ns/activitystreams#Public"],
                "tag": [
                    {
                        "type": "Mention",
                        "name": "@nameonly@remote.test",
                        "href": "",
                    }
                ],
            },
        }
    )
    assert status == 200

    with get_session() as s:
        post = s.query(Post).filter_by(ap_id="https://remote.test/notes/mentioned-handle").one()
        mentioned = s.query(User).filter_by(remote_url=actor_url).one()
        assert mentioned.id in post.mentioned_user_ids
    _clear_resolution_cache()
