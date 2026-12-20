"""Dangling boost pointer visibility tests.

A boost pointer row (content="", boost_of_id=...) must not be exposed when its
original post is deleted; otherwise the serializer returns a minimal stub with
no author and the client crashes rendering the feed.
"""

from app.db.database import get_session
from app.models import Boost, Post


def _boost_pointer(author_id, original_id, ap_id):
    with get_session() as s:
        pointer = Post(
            author_id=author_id,
            content="",
            visibility="public",
            boost_of_id=original_id,
            ap_id=ap_id,
        )
        s.add(pointer)
        s.add(Boost(user_id=author_id, post_id=original_id, ap_id=f"{ap_id}/boost"))
        s.commit()
        s.refresh(pointer)
        return pointer.id


def test_explore_excludes_boost_of_deleted_post(client, make_user, make_post):
    author = make_user("alice")
    booster = make_user("bob")
    original = make_post(author, content="<p>original</p>")
    pointer_id = _boost_pointer(booster.id, original.id, "http://localhost:3000/boosts/1")

    with get_session() as s:
        s.query(Post).filter_by(id=original.id).update({"is_deleted": True})
        s.commit()

    r = client.get("/api/explore")
    assert r.status_code == 200
    ids = {p["id"] for p in r.json()["posts"]}
    assert pointer_id not in ids
    assert original.id not in ids


def test_delete_post_marks_boost_pointers_deleted(client, auth_cookie, make_post):
    author, author_cookie = auth_cookie("alice")
    booster = auth_cookie("bob")[0]
    original = make_post(author, content="<p>original</p>")
    pointer_id = _boost_pointer(booster.id, original.id, "http://localhost:3000/boosts/2")

    r = client.post(f"/api/posts/{original.id}/delete", cookies=author_cookie)
    assert r.status_code == 200

    with get_session() as s:
        assert s.query(Post).get(original.id).is_deleted is True
        assert s.query(Post).get(pointer_id) is None
        assert s.query(Boost).filter_by(post_id=original.id).first() is None

    r = client.get("/api/explore")
    assert r.status_code == 200
    ids = {p["id"] for p in r.json()["posts"]}
    assert pointer_id not in ids
    assert original.id not in ids
