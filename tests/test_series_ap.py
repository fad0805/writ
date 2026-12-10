"""ActivityPub endpoints for series actors, collections, and episodes."""

from app.db.database import get_session
from app.models import Episode, Novel

AP_ACCEPT = {"Accept": "application/activity+json"}


def _create_series(client, cookie, title="Series", visibility="public"):
    r = client.post(
        "/api/series/new",
        data={"title": title, "description": "desc", "tags": "fantasy", "visibility": visibility},
        cookies=cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        return s.query(Novel).get(r.json()["novel_id"])


def _create_episode(client, cookie, novel_id, title="Episode", published=True):
    r = client.post(
        f"/api/series/{novel_id}/episodes/new",
        data={"title": title, "content": "<p>body</p>", "is_published": str(published).lower()},
        cookies=cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        return s.query(Episode).get(r.json()["episode_id"])


def test_series_collection_lists_public_and_unlisted(client, auth_cookie):
    alice, cookie = auth_cookie("alice")
    public = _create_series(client, cookie, "Public", "public")
    unlisted = _create_series(client, cookie, "Unlisted", "unlisted")
    private = _create_series(client, cookie, "Private", "private")

    r = client.get("/users/alice/series?page=1", headers=AP_ACCEPT)
    assert r.status_code == 200
    data = r.json()
    ids = {item["id"] for item in data["orderedItems"]}
    assert f"http://localhost:3000/series/{public.uuid}" in ids
    assert f"http://localhost:3000/series/{unlisted.uuid}" in ids
    assert f"http://localhost:3000/series/{private.uuid}" not in ids


def test_series_actor_json_and_lazy_key(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    novel = _create_series(client, cookie, "Actor Series")
    _create_episode(client, cookie, novel.id)

    r = client.get(f"/series/{novel.uuid}", headers=AP_ACCEPT)
    assert r.status_code == 200
    data = r.json()
    assert data["id"] == f"http://localhost:3000/series/{novel.uuid}"
    assert "Group" in data["type"] and "Series" in data["type"]
    assert data["inbox"].endswith(f"/series/{novel.uuid}/inbox")
    assert data["followers"].endswith(f"/series/{novel.uuid}/followers")
    assert data["publicKey"]["publicKeyPem"]
    assert data["writ:episodeCount"] == 1

    with get_session() as s:
        stored = s.query(Novel).get(novel.id)
        assert stored.public_key
        assert stored.private_key


def test_private_series_ap_endpoints_404(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    novel = _create_series(client, cookie, "Hidden", "private")
    episode = _create_episode(client, cookie, novel.id)

    assert client.get(f"/series/{novel.uuid}", headers=AP_ACCEPT).status_code == 404
    assert client.get(f"/series/{novel.uuid}/outbox", headers=AP_ACCEPT).status_code == 404
    assert client.get(f"/series/{novel.uuid}/episodes", headers=AP_ACCEPT).status_code == 404
    assert client.get(f"/series/{novel.uuid}/episodes/{episode.uuid}", headers=AP_ACCEPT).status_code == 404


def test_series_outbox_and_episode_collection_only_published(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    novel = _create_series(client, cookie, "Series")
    published = _create_episode(client, cookie, novel.id, "Published", True)
    _create_episode(client, cookie, novel.id, "Draft", False)

    outbox = client.get(f"/series/{novel.uuid}/outbox?page=1", headers=AP_ACCEPT).json()
    assert outbox["totalItems"] == 1
    assert outbox["orderedItems"][0]["object"]["id"].endswith(f"/episodes/{published.uuid}")

    collection = client.get(f"/series/{novel.uuid}/episodes?page=1", headers=AP_ACCEPT).json()
    assert collection["totalItems"] == 1
    assert collection["orderedItems"][0]["id"].endswith(f"/episodes/{published.uuid}")
    assert collection["orderedItems"][0]["content"] == ""


def test_episode_ap_object_has_series_metadata(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    novel = _create_series(client, cookie, "Series")
    episode = _create_episode(client, cookie, novel.id, "Chapter 1")

    r = client.get(f"/series/{novel.uuid}/episodes/{episode.uuid}", headers=AP_ACCEPT)
    assert r.status_code == 200
    data = r.json()
    assert data["type"] == "Episode"
    assert data["name"] == "Chapter 1"
    assert data["content"] == "<p>body</p>"
    assert data["writ:series"] == f"http://localhost:3000/series/{novel.uuid}"
    assert data["writ:episodeNumber"] == 1


def test_series_actor_browser_redirect(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")
    novel = _create_series(client, cookie, "Series")
    r = client.get(f"/series/{novel.uuid}", follow_redirects=False)
    assert r.status_code in (302, 307)
    assert r.headers["location"] == f"/series/{novel.id}"
