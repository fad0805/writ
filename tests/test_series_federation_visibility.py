"""Series federation visibility rules (remote-aware lists and search)."""

from app.db.database import get_session
from app.models import Novel


def _create(client, cookie, title, visibility="public", is_remote=False, **extra):
    if is_remote:
        with get_session() as s:
            from app.models import User

            user = s.query(User).filter_by(username=extra.get("author_username")).first()
            n = Novel(
                author_id=user.id,
                title=title,
                visibility=visibility,
                is_published=True,
                is_remote=True,
                ap_id=extra.get("ap_id") or f"https://remote.test/series/{title}",
            )
            s.add(n)
            s.commit()
            return n.id
    r = client.post(
        "/api/series/new",
        data={"title": title, "visibility": visibility, "status": "ongoing"},
        cookies=cookie,
    )
    assert r.status_code == 200
    return r.json()["novel_id"]


def _titles(items):
    return {n["title"] for n in items}


def test_all_series_is_local_public_only(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    _create(client, alice_cookie, "Public", "public")
    _create(client, alice_cookie, "Unlisted", "unlisted")
    _create(client, alice_cookie, "Private", "private")
    _create(client, alice_cookie, "Remote", "public", is_remote=True, author_username="alice")

    r = client.get("/api/series", cookies=alice_cookie)
    assert r.status_code == 200
    assert _titles(r.json()["novels"]) == {"Public"}


def test_profile_visibility_own_and_others(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    _bob, bob_cookie = auth_cookie("bob")
    _create(client, alice_cookie, "Public", "public")
    _create(client, alice_cookie, "Unlisted", "unlisted")
    _create(client, alice_cookie, "Private", "private")

    own = client.get("/api/users/alice", cookies=alice_cookie).json()
    assert _titles(own["novels"]) == {"Public", "Unlisted", "Private"}

    other = client.get("/api/users/alice", cookies=bob_cookie).json()
    assert _titles(other["novels"]) == {"Public", "Unlisted"}

    anonymous = client.get("/api/users/alice").json()
    assert _titles(anonymous["novels"]) == {"Public", "Unlisted"}


def test_search_series_own_all_others_public(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    _bob, bob_cookie = auth_cookie("bob")
    _create(client, alice_cookie, "Alice Public", "public")
    _create(client, alice_cookie, "Alice Unlisted", "unlisted")
    _create(client, alice_cookie, "Alice Private", "private")
    _create(client, bob_cookie, "Bob Public", "public")
    _create(client, bob_cookie, "Bob Unlisted", "unlisted")

    alice_search = client.get("/api/search?q=Alice", cookies=alice_cookie).json()
    assert _titles(alice_search["novels"]) == {
        "Alice Public",
        "Alice Unlisted",
        "Alice Private",
    }

    bob_search = client.get("/api/search?q=Alice", cookies=bob_cookie).json()
    assert _titles(bob_search["novels"]) == {"Alice Public"}

    anonymous = client.get("/api/search?q=Alice").json()
    assert _titles(anonymous["novels"]) == {"Alice Public"}


def test_series_search_suggestions_remote_public_only(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    _create(client, alice_cookie, "Alice Public", "public")
    _create(client, alice_cookie, "Alice Unlisted", "unlisted")

    own = client.get("/api/search/series?q=Alice", cookies=alice_cookie).json()
    assert _titles(own["series"]) == {"Alice Public", "Alice Unlisted"}

    _bob, bob_cookie = auth_cookie("bob")
    other = client.get("/api/search/series?q=Alice", cookies=bob_cookie).json()
    assert _titles(other["series"]) == {"Alice Public"}


def test_explore_only_local_public_series(client, auth_cookie):
    alice, alice_cookie = auth_cookie("alice")
    _create(client, alice_cookie, "Local Public", "public")
    _create(client, alice_cookie, "Remote Public", "public", is_remote=True, author_username="alice")

    r = client.get("/api/explore", cookies=alice_cookie)
    assert r.status_code == 200
    assert _titles(r.json()["novels"]) == {"Local Public"}
