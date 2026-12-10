"""Outbound series/episode federation activities."""

import pytest

import app.core.feed.series as series_mod


@pytest.fixture
def sent(monkeypatch):
    calls = []

    def fake_broadcast(user_id, activity, *, private_key, actor_uri, key_id=None, series_id=None):
        calls.append({
            "user_id": user_id,
            "activity": activity,
            "private_key": private_key,
            "actor_uri": actor_uri,
            "key_id": key_id,
            "series_id": series_id,
        })

    monkeypatch.setattr(series_mod, "broadcast_to_followers_as", fake_broadcast)
    monkeypatch.setattr(series_mod, "spawn", lambda fn, *args, **kwargs: fn(*args, **kwargs))
    return calls


def _create_series(client, cookie, visibility="public"):
    r = client.post(
        "/api/series/new",
        data={"title": "Series", "visibility": visibility},
        cookies=cookie,
    )
    assert r.status_code == 200
    return r.json()["novel_id"]


def _create_episode(client, cookie, novel_id, published=True):
    r = client.post(
        f"/api/series/{novel_id}/episodes/new",
        data={"title": "Episode", "content": "<p>body</p>", "is_published": str(published).lower()},
        cookies=cookie,
    )
    assert r.status_code == 200
    return r.json()["episode_id"]


def test_public_series_create_edit_delete_federates(client, auth_cookie, sent):
    alice, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie, "public")
    assert len(sent) == 1
    assert sent[0]["activity"]["type"] == "Create"
    assert sent[0]["activity"]["object"]["type"] == ["Group", "Series"]
    assert sent[0]["activity"]["actor"] == sent[0]["activity"]["object"]["id"]
    assert sent[0]["actor_uri"] == sent[0]["activity"]["actor"]
    assert sent[0]["key_id"].endswith("#main-key")
    assert sent[0]["private_key"]
    assert sent[0]["series_id"] == novel_id

    client.post(f"/api/series/{novel_id}/edit", data={"title": "Updated"}, cookies=cookie)
    assert sent[-1]["activity"]["type"] == "Update"
    assert sent[-1]["activity"]["object"]["name"] == "Updated"

    client.post(f"/api/series/{novel_id}/delete", cookies=cookie)
    assert sent[-1]["activity"]["type"] == "Delete"


def test_private_series_does_not_federate(client, auth_cookie, sent):
    _alice, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie, "private")
    assert sent == []

    client.post(f"/api/series/{novel_id}/edit", data={"title": "Still hidden", "visibility": "private"}, cookies=cookie)
    assert sent == []


def test_series_edit_to_private_sends_delete(client, auth_cookie, sent):
    _alice, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie, "public")
    sent.clear()

    client.post(f"/api/series/{novel_id}/edit", data={"title": "Hidden", "visibility": "private"}, cookies=cookie)
    assert sent[-1]["activity"]["type"] == "Delete"


def test_episode_create_edit_unpublish_delete_federates(client, auth_cookie, sent):
    _alice, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie, "public")
    sent.clear()

    episode_id = _create_episode(client, cookie, novel_id, True)
    assert sent[-1]["activity"]["type"] == "Create"
    assert sent[-1]["activity"]["object"]["type"] == "Episode"
    assert sent[-1]["series_id"] == novel_id

    client.post(
        f"/api/series/{novel_id}/episodes/{episode_id}/edit",
        data={"title": "Edited", "content": "<p>body</p>", "is_published": "true"},
        cookies=cookie,
    )
    assert sent[-1]["activity"]["type"] == "Update"

    client.post(
        f"/api/series/{novel_id}/episodes/{episode_id}/edit",
        data={"title": "Edited", "content": "<p>body</p>", "is_published": "false"},
        cookies=cookie,
    )
    assert sent[-1]["activity"]["type"] == "Delete"

    # 다시 공개한 뒤 삭제하면 Delete가 한 번 더 나간다.
    client.post(
        f"/api/series/{novel_id}/episodes/{episode_id}/edit",
        data={"title": "Edited", "content": "<p>body</p>", "is_published": "true"},
        cookies=cookie,
    )
    sent.clear()
    client.post(f"/api/series/{novel_id}/episodes/{episode_id}/delete", cookies=cookie)
    assert sent[-1]["activity"]["type"] == "Delete"
