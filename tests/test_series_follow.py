"""Series follow federation between WRIT instances."""

import app.core.activitypub._inbound_series as inbound_series
import app.routes.api._novels as novels_module
from app.core.activitypub._inbound_follow import _handle_follow
from app.core.activitypub._inbound_interactions import _handle_undo
from app.core.activitypub._outbound import _remote_follower_inboxes, _series_follower_inboxes
from app.db.database import get_session
from app.models import Episode, Follow, Novel, Notification, SeriesFollow, User


def _make_remote_user(make_user, username="remotealice"):
    user = make_user(username)
    with get_session() as s:
        u = s.query(User).get(user.id)
        u.username = f"{username}@remote.test"
        u.is_remote = True
        u.remote_url = f"https://remote.test/users/{username}"
        u.profile_url = u.remote_url
        u.inbox_url = f"https://remote.test/users/{username}/inbox"
        s.commit()
        s.refresh(u)
        return u


def _create_local_series(client, cookie):
    r = client.post("/api/series/new", data={"title": "Local Series", "visibility": "public"}, cookies=cookie)
    assert r.status_code == 200
    with get_session() as s:
        return s.query(Novel).get(r.json()["novel_id"])


def _create_remote_series(make_user, owner_username="remotebob"):
    owner = _make_remote_user(make_user, owner_username)
    series_id = f"https://remote.test/series/{owner_username}-series"
    with get_session() as s:
        novel = Novel(
            uuid=f"{owner_username}-uuid",
            author_id=owner.id,
            title="Remote Series",
            number="",
            ap_id=series_id,
            remote_url=series_id,
            is_remote=True,
            is_published=True,
            visibility="public",
        )
        s.add(novel)
        s.commit()
        s.refresh(novel)
        return novel


def test_remote_follow_local_series_creates_follow_and_accept(client, auth_cookie, make_user, monkeypatch):
    _alice, cookie = auth_cookie("alice")
    novel = _create_local_series(client, cookie)
    follower = _make_remote_user(make_user)
    accepts = []

    def fake_accept(series, activity_id, follower_actor_url, follower_inbox, private_key):
        accepts.append((series.id, activity_id, follower_actor_url, follower_inbox))

    monkeypatch.setattr(inbound_series, "_send_series_accept", fake_accept)
    activity = {
        "id": f"{follower.remote_url}/follows/1",
        "type": "Follow",
        "actor": follower.remote_url,
        "object": novel.ap_id,
    }
    status, _ = _handle_follow(activity)
    assert status == 200
    with get_session() as s:
        follow = s.query(SeriesFollow).filter_by(user_id=follower.id, novel_id=novel.id).first()
        assert follow is not None
        assert follow.accepted is True
        assert follow.ap_activity_id == activity["id"]
    assert accepts and accepts[0][1] == activity["id"]

    undo = {
        "id": f"{follower.remote_url}/undo/1",
        "type": "Undo",
        "actor": follower.remote_url,
        "object": {
            "id": activity["id"],
            "type": "Follow",
            "actor": follower.remote_url,
            "object": novel.ap_id,
        },
    }
    status, _ = _handle_undo(undo)
    assert status == 200
    with get_session() as s:
        assert s.query(SeriesFollow).filter_by(user_id=follower.id, novel_id=novel.id).first() is None


def test_local_user_follows_remote_series_and_unfollows(client, auth_cookie, make_user, monkeypatch):
    _alice, cookie = auth_cookie("alice")
    remote = _create_remote_series(make_user)
    sent = []

    def fake_post(inbox_url, activity, sender=None, **kwargs):
        sent.append((inbox_url, activity, kwargs))

    monkeypatch.setattr(novels_module, "_post_to_inbox", fake_post)
    monkeypatch.setattr(novels_module, "spawn", lambda *args, **kwargs: None)

    r = client.post(f"/api/series/{remote.id}/follow", cookies=cookie)
    assert r.status_code == 200
    assert sent[-1][0] == f"{remote.ap_id}/inbox"
    assert sent[-1][1]["type"] == "Follow"
    assert sent[-1][1]["object"] == remote.ap_id
    with get_session() as s:
        follow = s.query(SeriesFollow).filter_by(novel_id=remote.id).first()
        assert follow is not None
        assert follow.ap_activity_id == sent[-1][1]["id"]

    r = client.post(f"/api/series/{remote.id}/unfollow", cookies=cookie)
    assert r.status_code == 200
    assert sent[-1][1]["type"] == "Undo"
    assert sent[-1][1]["object"]["id"].endswith("/follows/series/{}".format(remote.id)) or sent[-1][1]["object"]["type"] == "Follow"
    with get_session() as s:
        assert s.query(SeriesFollow).filter_by(novel_id=remote.id).first() is None


def test_structured_delivery_only_targets_writ_capable_instances(client, auth_cookie, make_user):
    alice, cookie = auth_cookie("alice")
    writ_user = _make_remote_user(make_user, "writfriend")
    note_user = _make_remote_user(make_user, "notefriend")
    with get_session() as s:
        s.query(User).get(writ_user.id).supports_series = True
        s.query(User).get(note_user.id).supports_series = False
        s.add(Follow(follower_id=writ_user.id, following_id=alice.id, accepted=True))
        s.add(Follow(follower_id=note_user.id, following_id=alice.id, accepted=True))
        s.commit()

    novel = _create_local_series(client, cookie)
    with get_session() as s:
        s.add(SeriesFollow(user_id=writ_user.id, novel_id=novel.id, accepted=True))
        s.add(SeriesFollow(user_id=note_user.id, novel_id=novel.id, accepted=True))
        s.commit()

    assert _remote_follower_inboxes(alice.id, writ_only=True) == {writ_user.inbox_url}
    assert _series_follower_inboxes(novel.id) == {writ_user.inbox_url}


def test_inbound_episode_notifies_local_series_followers(client, auth_cookie, make_user, monkeypatch):
    alice, cookie = auth_cookie("alice")
    remote = _create_remote_series(make_user)
    with get_session() as s:
        s.add(SeriesFollow(user_id=alice.id, novel_id=remote.id, accepted=True))
        s.commit()

    from app.core.activitypub import _handle_create

    episode_id = f"{remote.ap_id}/episodes/1"
    obj = {
        "id": episode_id,
        "type": "Episode",
        "name": "Episode 1",
        "content": "<p>body</p>",
        "attributedTo": remote.author.remote_url,
        "writ:series": remote.ap_id,
        "writ:episodeNumber": 1,
        "published": "2026-01-01T00:00:00Z",
    }
    status, _ = _handle_create({"type": "Create", "actor": remote.ap_id, "object": obj})
    assert status == 200
    with get_session() as s:
        notif = s.query(Notification).filter_by(
            user_id=alice.id,
            notification_type="new_episode",
        ).first()
        assert notif is not None
        assert '"episode_title": "Episode 1"' in notif.metadata_json

    # 수정은 새 알림을 만들지 않는다.
    status, _ = _handle_create({
        "type": "Create",
        "actor": remote.ap_id,
        "object": {**obj, "name": "Episode 1 edited"},
    })
    assert status == 200
    with get_session() as s:
        assert s.query(Notification).filter_by(
            user_id=alice.id,
            notification_type="new_episode",
        ).count() == 1
