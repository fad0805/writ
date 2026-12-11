"""Private user-list helpers shared by the native and Mastodon APIs."""
from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import UserList, UserListMember


def get_owned_list(db: Session, user, list_id: int) -> UserList:
    """Return a list owned by ``user`` or raise 404 (do not leak others' lists)."""
    lst = db.query(UserList).filter_by(id=list_id, user_id=user.id).first()
    if not lst:
        raise HTTPException(status_code=404, detail="Record not found")
    return lst


def get_list_member_ids(db: Session, list_id: int) -> set[int]:
    return {
        int(row[0])
        for row in db.query(UserListMember.member_id).filter_by(list_id=list_id).all()
    }


def get_list_boost_hidden_ids(db: Session, list_id: int) -> set[int]:
    """Members whose boosts should be hidden in this list's timeline."""
    return {
        int(row[0])
        for row in db.query(UserListMember.member_id)
        .filter_by(list_id=list_id, show_boosts=False)
        .all()
    }


def list_to_json(lst: UserList, *, contains_member: bool | None = None) -> dict:
    data = {
        "id": lst.id,
        "title": lst.title or "",
        "replies_policy": lst.replies_policy or "list",
        "exclusive": bool(lst.exclusive),
        "member_count": len(lst.members or []),
        "created_at": lst.created_at.isoformat() if lst.created_at else None,
    }
    if contains_member is not None:
        data["contains_member"] = contains_member
    return data


def mastodon_list_json(lst: UserList) -> dict:
    """Mastodon API List entity. IDs are strings in the Mastodon spec."""
    return {
        "id": str(lst.id),
        "title": lst.title or "",
        "replies_policy": lst.replies_policy or "list",
        "exclusive": bool(lst.exclusive),
    }
