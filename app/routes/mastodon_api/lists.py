"""Mastodon-compatible private user lists (/api/v1/lists*)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session as SASession

from app.core.lists import get_owned_list, mastodon_list_json
from app.db.database import get_db
from app.models import User, UserList, UserListMember, now
from app.routes.mastodon_api._common import (
    MastodonAPIError,
    _account_json,
    _build_account_counts_map,
    _require_bearer,
)

router = APIRouter()

_REPLIES_POLICIES = {"followed", "list", "none"}


async def _body(request: Request) -> dict:
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            body = await request.json()
        except Exception:
            body = {}
        return body if isinstance(body, dict) else {}
    form = await request.form()
    return {key: form.get(key) for key in form}


async def _account_ids(request: Request) -> list[int]:
    content_type = request.headers.get("content-type", "")
    raw: list[str] = []
    if "application/json" in content_type:
        try:
            body = await request.json()
        except Exception:
            body = {}
        if isinstance(body, dict):
            values = body.get("account_ids") or body.get("account_ids[]") or []
            if isinstance(values, (str, int)):
                values = [values]
            if isinstance(values, list):
                raw = [str(value) for value in values]
    else:
        form = await request.form()
        raw = form.getlist("account_ids[]") or form.getlist("account_ids")

    ids: list[int] = []
    for value in raw:
        try:
            account_id = int(value)
        except (TypeError, ValueError):
            continue
        if account_id > 0 and account_id not in ids:
            ids.append(account_id)
    return ids


def _validate_title(value) -> str:
    title = str(value or "").strip()[:100]
    if not title:
        raise MastodonAPIError(status_code=422, detail="Title can't be blank")
    return title


def _replies_policy(value) -> str:
    policy = str(value or "list")
    return policy if policy in _REPLIES_POLICIES else "list"


@router.get("/v1/lists")
def get_lists(request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lists = (
        db.query(UserList)
        .filter_by(user_id=user.id)
        .order_by(UserList.id.asc())
        .all()
    )
    return [mastodon_list_json(lst) for lst in lists]


@router.get("/v1/lists/{list_id}")
def get_list(list_id: str, request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    return mastodon_list_json(lst)


@router.post("/v1/lists")
async def create_list(request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    body = await _body(request)
    lst = UserList(
        user_id=user.id,
        title=_validate_title(body.get("title")),
        replies_policy=_replies_policy(body.get("replies_policy")),
    )
    db.add(lst)
    db.commit()
    db.refresh(lst)
    return mastodon_list_json(lst)


@router.put("/v1/lists/{list_id}")
async def update_list(list_id: str, request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    body = await _body(request)
    if "title" in body:
        lst.title = _validate_title(body.get("title"))
    if "replies_policy" in body:
        lst.replies_policy = _replies_policy(body.get("replies_policy"))
    lst.updated_at = now()
    db.commit()
    db.refresh(lst)
    return mastodon_list_json(lst)


@router.delete("/v1/lists/{list_id}")
def delete_list(list_id: str, request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    db.delete(lst)
    db.commit()
    return {}


@router.get("/v1/lists/{list_id}/accounts")
def get_list_accounts(list_id: str, request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    memberships = (
        db.query(UserListMember)
        .filter_by(list_id=lst.id)
        .order_by(UserListMember.id.asc())
        .all()
    )
    accounts = [m.member for m in memberships if m.member]
    counts = _build_account_counts_map({account.id for account in accounts}, db)
    return [
        _account_json(account, db, viewer=user, _counts=counts.get(account.id))
        for account in accounts
    ]


@router.post("/v1/lists/{list_id}/accounts")
async def add_list_accounts(list_id: str, request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    account_ids = await _account_ids(request)
    if account_ids:
        found = {
            row[0]
            for row in db.query(User.id).filter(User.id.in_(account_ids)).all()
        }
        missing = [account_id for account_id in account_ids if account_id not in found]
        if missing:
            raise MastodonAPIError(status_code=404, detail="Record not found")
        existing = {
            row[0]
            for row in db.query(UserListMember.member_id)
            .filter(
                UserListMember.list_id == lst.id,
                UserListMember.member_id.in_(account_ids),
            )
            .all()
        }
        for account_id in account_ids:
            if account_id not in existing:
                # 리스트 추가는 비공개 로컬 동작이므로 상대에게 알림을 보내지 않는다.
                db.add(UserListMember(list_id=lst.id, member_id=account_id))
    db.commit()
    return {}


@router.delete("/v1/lists/{list_id}/accounts")
async def remove_list_accounts(list_id: str, request: Request, db: SASession = Depends(get_db)):
    user = _require_bearer(request, db)
    lst = get_owned_list(db, user, _parse_list_id(list_id))
    account_ids = await _account_ids(request)
    if account_ids:
        db.query(UserListMember).filter(
            UserListMember.list_id == lst.id,
            UserListMember.member_id.in_(account_ids),
        ).delete(synchronize_session=False)
    db.commit()
    return {}


def _parse_list_id(value: str) -> int:
    try:
        list_id = int(value)
    except (TypeError, ValueError):
        raise MastodonAPIError(status_code=404, detail="Record not found") from None
    if list_id <= 0:
        raise MastodonAPIError(status_code=404, detail="Record not found")
    return list_id
