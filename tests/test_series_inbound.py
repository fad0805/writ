"""Inbound series/episode federation and remote series collection sync."""

import pytest

import app.core.activitypub._inbound_series as inbound_series
from app.core.activitypub import _handle_create, _handle_delete, _handle_update
from app.db.database import get_session
from app.models import Episode, Novel, User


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


def _series_obj(owner_url: str, series_id: str = "https://remote.test/series/abc", visibility="public"):
    return {
        "id": series_id,
        "type": ["Group", "Series"],
        "name": "Remote Series",
        "summary": "Remote description",
        "url": "https://remote.test/series/123",
        "attributedTo": owner_url,
        "writ:owner": owner_url,
        "writ:seriesVisibility": visibility,
        "writ:seriesStatus": "ongoing",
        "inbox": f"{series_id}/inbox",
        "outbox": f"{series_id}/outbox",
        "followers": f"{series_id}/followers",
        "published": "2026-01-01T00:00:00Z",
        "updated": "2026-01-02T00:00:00Z",
        "tag": [{"type": "Hashtag", "name": "#fantasy"}],
    }


def _episode_obj(owner_url: str, series_id: str, episode_id="https://remote.test/series/abc/episodes/1"):
    return {
        "id": episode_id,
        "type": "Episode",
        "name": "Remote Episode",
        "summary": "Episode summary",
        "content": '<p>Hello</p><script>alert(1)</script>',
        "attributedTo": owner_url,
        "writ:series": series_id,
        "writ:episodeNumber": 3,
        "writ:comment": "comment",
        "writ:viewMode": "text",
        "writ:comicViewMode": "paged",
        "writ:readingDirection": "ltr",
        "writ:pageMode": False,
        "published": "2026-01-03T00:00:00Z",
        "updated": "2026-01-04T00:00:00Z",
    }


def test_inbound_series_create_update_delete(make_user):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/abc"

    status, _ = _handle_create({
        "type": "Create",
        "actor": series_id,
        "object": _series_obj(owner_url, series_id),
    })
    assert status == 200
    with get_session() as s:
        novel = s.query(Novel).filter_by(ap_id=series_id).first()
        assert novel is not None
        assert novel.is_remote is True
        assert novel.title == "Remote Series"
        assert novel.description == "Remote description"
        assert novel.visibility == "public"
        assert novel.tags == "fantasy"
        assert novel.author_id == remote.id

    status, _ = _handle_update({
        "type": "Update",
        "actor": series_id,
        "object": {**_series_obj(owner_url, series_id), "name": "Updated Series"},
    })
    assert status == 200
    with get_session() as s:
        assert s.query(Novel).filter_by(ap_id=series_id).first().title == "Updated Series"

    status, _ = _handle_delete({
        "type": "Delete",
        "actor": series_id,
        "object": series_id,
    })
    assert status == 200
    with get_session() as s:
        assert s.query(Novel).filter_by(ap_id=series_id).first().is_deleted is True


def test_inbound_private_series_not_stored(make_user):
    remote = _make_remote_user(make_user)
    series_id = "https://remote.test/series/private"
    status, _ = _handle_create({
        "type": "Create",
        "actor": series_id,
        "object": _series_obj(remote.remote_url, series_id, visibility="private"),
    })
    assert status == 400
    with get_session() as s:
        assert s.query(Novel).filter_by(ap_id=series_id).first() is None


def test_inbound_episode_create_update_delete(make_user):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/abc"
    episode_id = "https://remote.test/series/abc/episodes/1"
    _handle_create({"type": "Create", "actor": series_id, "object": _series_obj(owner_url, series_id)})

    status, _ = _handle_create({
        "type": "Create",
        "actor": series_id,
        "object": _episode_obj(owner_url, series_id, episode_id),
    })
    assert status == 200
    with get_session() as s:
        episode = s.query(Episode).filter_by(ap_id=episode_id).first()
        assert episode is not None
        assert episode.episode_number == 3
        assert episode.title == "Remote Episode"
        assert "<script>" not in episode.content
        assert episode.is_remote is True

    status, _ = _handle_update({
        "type": "Update",
        "actor": series_id,
        "object": {**_episode_obj(owner_url, series_id, episode_id), "name": "Updated Episode"},
    })
    assert status == 200
    with get_session() as s:
        assert s.query(Episode).filter_by(ap_id=episode_id).first().title == "Updated Episode"

    status, _ = _handle_delete({
        "type": "Delete",
        "actor": series_id,
        "object": episode_id,
    })
    assert status == 200
    with get_session() as s:
        assert s.query(Episode).filter_by(ap_id=episode_id).first().is_deleted is True


def test_inbound_episode_fetches_missing_series(make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/abc"
    episode_id = "https://remote.test/series/abc/episodes/1"

    calls = []

    def fake_ap_fetch(url, signer, **kwargs):
        calls.append(url)
        return {"object": _series_obj(owner_url, series_id)}

    monkeypatch.setattr(inbound_series, "_ap_fetch", fake_ap_fetch)
    status, _ = _handle_create({
        "type": "Create",
        "actor": series_id,
        "object": _episode_obj(owner_url, series_id, episode_id),
    })
    assert status == 200
    assert calls == [series_id]
    with get_session() as s:
        assert s.query(Novel).filter_by(ap_id=series_id).first() is not None
        assert s.query(Episode).filter_by(ap_id=episode_id).first() is not None


def test_sync_remote_series_collection(make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/abc"
    calls = []

    def fake_ap_fetch(url, signer, **kwargs):
        calls.append(url)
        return {
            "type": "OrderedCollectionPage",
            "orderedItems": [_series_obj(owner_url, series_id)],
            "next": None,
        }

    monkeypatch.setattr(inbound_series, "_ap_fetch", fake_ap_fetch)
    assert inbound_series.sync_remote_series(remote.id) == 1
    assert calls == [f"{owner_url}/series"]
    with get_session() as s:
        assert s.query(Novel).filter_by(ap_id=series_id).first() is not None


def test_remote_profile_shows_synced_series(client, make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/abc"

    def fake_ap_fetch(url, signer, **kwargs):
        return {
            "type": "OrderedCollectionPage",
            "orderedItems": [_series_obj(owner_url, series_id)],
            "next": None,
        }

    monkeypatch.setattr(inbound_series, "_ap_fetch", fake_ap_fetch)
    inbound_series.sync_remote_series(remote.id)

    r = client.get(f"/api/users/{remote.username}")
    assert r.status_code == 200
    assert "Remote Series" in {n["title"] for n in r.json()["novels"]}


def test_remote_profile_first_load_syncs_series(client, make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/first-load"
    inbound_series._series_sync_cache.clear()

    def fake_ap_fetch(url, signer, **kwargs):
        return {
            "type": "OrderedCollectionPage",
            "orderedItems": [_series_obj(owner_url, series_id)],
            "next": None,
        }

    monkeypatch.setattr(inbound_series, "_ap_fetch", fake_ap_fetch)
    r = client.get(f"/api/users/{remote.username}")
    assert r.status_code == 200
    assert "Remote Series" in {n["title"] for n in r.json()["novels"]}


def test_remote_profile_refresh_updates_existing_series(client, make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/refresh"
    old = {**_series_obj(owner_url, series_id), "name": "Old Series"}
    inbound_series._store_remote_series(old, series_id)
    inbound_series._series_sync_cache.clear()

    def fake_ap_fetch(url, signer, **kwargs):
        return {
            "type": "OrderedCollectionPage",
            "orderedItems": [{**old, "name": "New Series"}],
            "next": None,
        }

    monkeypatch.setattr(inbound_series, "_ap_fetch", fake_ap_fetch)
    r = client.get(f"/api/users/{remote.username}")
    assert r.status_code == 200
    assert "New Series" in {n["title"] for n in r.json()["novels"]}


def test_remote_profile_refresh_fetches_new_series(client, make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/refresh-new"
    series2_id = "https://remote.test/series/refresh-new-2"
    inbound_series._series_sync_cache.clear()
    monkeypatch.setattr(inbound_series, "spawn", lambda *args, **kwargs: None)

    items = [_series_obj(owner_url, series_id)]
    monkeypatch.setattr(
        inbound_series,
        "_ap_fetch",
        lambda url, signer, **kwargs: {
            "type": "OrderedCollectionPage",
            "orderedItems": items,
            "next": None,
        },
    )

    r1 = client.get(f"/api/users/{remote.username}")
    assert r1.status_code == 200
    assert {n["title"] for n in r1.json()["novels"]} == {"Remote Series"}

    items.append({**_series_obj(owner_url, series2_id), "name": "Second Series"})
    r2 = client.get(f"/api/users/{remote.username}")
    assert r2.status_code == 200
    assert {n["title"] for n in r2.json()["novels"]} == {"Remote Series", "Second Series"}


def test_sync_remote_series_episodes_and_fetch_content(make_user, monkeypatch):
    remote = _make_remote_user(make_user)
    owner_url = remote.remote_url
    series_id = "https://remote.test/series/abc"
    episode_id = f"{series_id}/episodes/1"
    inbound_series._store_remote_series(_series_obj(owner_url, series_id), series_id)

    calls = []

    def fake_collection(url, signer, **kwargs):
        calls.append(url)
        return {
            "type": "OrderedCollectionPage",
            "orderedItems": [_episode_obj(owner_url, series_id, episode_id) | {"content": ""}],
            "next": None,
        }

    monkeypatch.setattr(inbound_series, "_ap_fetch", fake_collection)
    with get_session() as s:
        novel = s.query(Novel).filter_by(ap_id=series_id).first()
        novel_id = novel.id
    assert inbound_series.sync_remote_series_episodes(novel_id) == 1
    assert calls == [f"{series_id}/episodes"]
    with get_session() as s:
        episode = s.query(Episode).filter_by(ap_id=episode_id).first()
        assert episode is not None
        assert episode.content == ""
        episode_row_id = episode.id

    monkeypatch.setattr(
        inbound_series,
        "_ap_fetch",
        lambda url, signer, **kwargs: {"object": _episode_obj(owner_url, series_id, episode_id)},
    )
    assert inbound_series.fetch_remote_episode_content(episode_row_id) is True
    with get_session() as s:
        episode = s.query(Episode).filter_by(ap_id=episode_id).first()
        assert "Hello" in episode.content
