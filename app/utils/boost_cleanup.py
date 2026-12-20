"""Helpers for cleaning up boost pointer rows when their original post is deleted."""

from app.models import Bookmark, Boost, Like, Notification, Post, Vote


def delete_boost_pointers(session, post_id: int) -> list[int]:
    """Hard-delete boost pointer posts referencing ``post_id`` and their interactions.

    A boost pointer is an empty placeholder post (``content=""``,
    ``boost_of_id=<original>``). Once the original is gone the pointer has no
    meaning, so it is removed instead of being soft-deleted. Returns the deleted
    pointer ids so callers can broadcast deletions if desired.
    """
    pointer_ids = [
        pid for (pid,) in session.query(Post.id).filter(Post.boost_of_id == post_id).all()
    ]
    if not pointer_ids:
        return []

    session.query(Like).filter(Like.post_id.in_(pointer_ids)).delete(synchronize_session=False)
    session.query(Bookmark).filter(Bookmark.post_id.in_(pointer_ids)).delete(synchronize_session=False)
    session.query(Vote).filter(Vote.post_id.in_(pointer_ids)).delete(synchronize_session=False)
    session.query(Notification).filter(Notification.post_id.in_(pointer_ids)).delete(synchronize_session=False)
    session.query(Boost).filter(Boost.post_id.in_(pointer_ids)).delete(synchronize_session=False)
    session.query(Post).filter(Post.in_reply_to_id.in_(pointer_ids)).update(
        {Post.in_reply_to_id: None}, synchronize_session=False
    )
    session.query(Post).filter(Post.quote_of_id.in_(pointer_ids)).update(
        {Post.quote_of_id: None, Post.quote_of_ap_id: ""}, synchronize_session=False
    )
    session.query(Post).filter(Post.id.in_(pointer_ids)).delete(synchronize_session=False)
    return pointer_ids
