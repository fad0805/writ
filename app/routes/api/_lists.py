"""Private user-list endpoints for the WRIT web client."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from app.core.auth import require_active_auth
from app.core.lists import get_owned_list, list_to_json
from app.db.database import get_db
from app.models import User, UserList, UserListMember, now
from app.serializers import _user_json

lists_router = APIRouter()


async def _body(request: Request) -> dict:
    try:
        body = await request.json()
    except Exception:
        body = {}
    return body if isinstance(body, dict) else {}


def _parse_list_id(value: str | int) -> int:
    try:
        list_id = int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=404, detail="List not found") from None
    if list_id <= 0:
        raise HTTPException(status_code=404, detail="List not found")
    return list_id


def _parse_user_ids(body: dict) -> list[int]:
    raw = body.get("user_ids") or body.get("user_ids[]") or []
    if isinstance(raw, (str, int)):
        raw = [raw]
    if not isinstance(raw, list):
        return []
    ids: list[int] = []
    for value in raw:
        try:
            user_id = int(value)
        except (TypeError, ValueError):
            continue
        if user_id > 0 and user_id not in ids:
            ids.append(user_id)
    return ids


def _validate_title(value) -> str:
    title = str(value or "").strip()[:100]
    if not title:
        raise HTTPException(status_code=422, detail="리스트 이름을 입력해 주세요")
    return title


def _validate_members(db: Session, user_ids: list[int]) -> None:
    if not user_ids:
        return
    found = {row[0] for row in db.query(User.id).filter(User.id.in_(user_ids)).all()}
    if any(user_id not in found for user_id in user_ids):
        # 원격 계정도 서버 DB에 이미 들어온 경우에만 추가할 수 있다.
        raise HTTPException(status_code=404, detail="Account not found")


@lists_router.get("/lists")
def api_lists(
    request: Request,
    db: Session = Depends(get_db),
    member_id: int | None = Query(None),
):
    user = require_active_auth(request)
    lists = (
        db.query(UserList)
        .filter_by(user_id=user.id)
        .order_by(UserList.id.asc())
        .all()
    )
    contained: set[int] = set()
    if member_id is not None:
        contained = {
            row[0]
            for row in db.query(UserListMember.list_id)
            .filter_by(member_id=member_id)
            .all()
        }
    return {
        "lists": [
            list_to_json(lst, contains_member=lst.id in contained if member_id is not None else None)
            for lst in lists
        ]
    }


@lists_router.post("/lists")
async def api_create_list(request: Request, db: Session = Depends(get_db)):
    user = require_active_auth(request)
    body = await _body(request)
    lst = UserList(user_id=user.id, title=_validate_title(body.get("title")))
    db.add(lst)
    db.commit()
    db.refresh(lst)
    return {"list": list_to_json(lst)}


@lists_router.post("/lists/{list_id}/update")
async def api_update_list(list_id: str, request: Request, db: Session = Depends(get_db)):
    user = require_active_auth(request)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    body = await _body(request)
    lst.title = _validate_title(body.get("title", lst.title))
    lst.updated_at = now()
    db.commit()
    db.refresh(lst)
    return {"list": list_to_json(lst)}


@lists_router.post("/lists/{list_id}/delete")
def api_delete_list(list_id: str, request: Request, db: Session = Depends(get_db)):
    user = require_active_auth(request)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    db.delete(lst)
    db.commit()
    return {"ok": True}


@lists_router.get("/lists/{list_id}/members")
def api_list_members(
    list_id: str,
    request: Request,
    db: Session = Depends(get_db),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
):
    user = require_active_auth(request)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    total = db.query(UserListMember).filter_by(list_id=lst.id).count()
    memberships = (
        db.query(UserListMember)
        .filter_by(list_id=lst.id)
        .order_by(UserListMember.id.asc())
        .offset(offset)
        .limit(limit + 1)
        .all()
    )
    has_more = len(memberships) > limit
    memberships = memberships[:limit]

    users = []
    for membership in memberships:
        if not membership.member:
            continue
        users.append({
            **_user_json(membership.member),
            "show_boosts": bool(membership.show_boosts),
        })
    return {"users": users, "total": total, "has_more": has_more}


@lists_router.post("/lists/{list_id}/members")
async def api_add_list_members(list_id: str, request: Request, db: Session = Depends(get_db)):
    user = require_active_auth(request)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    body = await _body(request)
    user_ids = _parse_user_ids(body)
    _validate_members(db, user_ids)
    existing = {
        row[0]
        for row in db.query(UserListMember.member_id)
        .filter(
            UserListMember.list_id == lst.id,
            UserListMember.member_id.in_(user_ids),
        )
        .all()
    } if user_ids else set()
    added = 0
    for user_id in user_ids:
        if user_id in existing:
            continue
        # 리스트 추가는 로컬 비공개 동작이므로 대상에게 알림을 만들지 않는다.
        db.add(UserListMember(list_id=lst.id, member_id=user_id))
        added += 1
    db.commit()
    return {"ok": True, "added": added}


@lists_router.post("/lists/{list_id}/members/remove")
async def api_remove_list_members(list_id: str, request: Request, db: Session = Depends(get_db)):
    user = require_active_auth(request)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    body = await _body(request)
    user_ids = _parse_user_ids(body)
    if user_ids:
        db.query(UserListMember).filter(
            UserListMember.list_id == lst.id,
            UserListMember.member_id.in_(user_ids),
        ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


@lists_router.post("/lists/{list_id}/members/{member_id}/boosts")
async def api_update_member_boosts(
    list_id: str,
    member_id: str,
    request: Request,
    db: Session = Depends(get_db),
):
    user = require_active_auth(request)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    body = await _body(request)
    membership = (
        db.query(UserListMember)
        .filter_by(list_id=lst.id, member_id=_parse_list_id(member_id))
        .first()
    )
    if not membership:
        raise HTTPException(status_code=404, detail="List member not found")
    membership.show_boosts = bool(body.get("show_boosts", True))
    db.commit()
    return {"ok": True, "show_boosts": membership.show_boosts}
