"""사용자별 덱 모드 레이아웃 저장/조회."""
from fastapi import APIRouter, HTTPException, Request

from app.core.auth import require_active_auth, require_auth
from app.db.database import get_session
from app.models import User

deck_router = APIRouter()

ALLOWED_KINDS = {
    "home",
    "social",
    "local",
    "federated",
    "notifications",
    "search",
    "tag",
    "bookmarks",
    "favorites",
    "list",
}
MAX_COLUMNS = 20


def _sanitize_columns(raw: object) -> list[dict]:
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="columns must be an array")
    columns: list[dict] = []
    seen_ids: set[str] = set()
    seen_list_ids: set[int] = set()
    for item in raw:
        if isinstance(item, str):
            kind = item
            raw_id = None
            tag = None
            query = None
            raw_list_id = None
            raw_list_title = None
        elif isinstance(item, dict):
            kind = item.get("kind")
            raw_id = item.get("id")
            tag = item.get("tag")
            query = item.get("query")
            raw_list_id = item.get("listId")
            raw_list_title = item.get("listTitle")
        else:
            continue
        if not isinstance(kind, str) or kind not in ALLOWED_KINDS:
            continue
        column_id = raw_id.strip()[:128] if isinstance(raw_id, str) else ""
        if column_id:
            if column_id in seen_ids:
                continue
            seen_ids.add(column_id)
            column = {"kind": kind, "id": column_id}
        else:
            # Legacy payloads without ids stay backwards-compatible and only
            # allow one column per kind.
            if kind in seen_ids:
                continue
            seen_ids.add(kind)
            column = {"kind": kind}
        if kind == "tag" and isinstance(tag, str):
            tag_name = tag.strip().lstrip("#").lower()
            if tag_name:
                column["tag"] = tag_name[:128]
        elif kind == "search" and isinstance(query, str):
            search_query = query.strip()
            if search_query:
                column["query"] = search_query[:128]
        elif kind == "list":
            try:
                list_id = int(raw_list_id)
            except (TypeError, ValueError):
                continue
            if list_id <= 0 or list_id in seen_list_ids:
                continue
            seen_list_ids.add(list_id)
            column["listId"] = list_id
            if isinstance(raw_list_title, str) and raw_list_title.strip():
                column["listTitle"] = raw_list_title.strip()[:100]
        columns.append(column)
        if len(columns) >= MAX_COLUMNS:
            break
    return columns


@deck_router.get("/deck/layout")
def get_deck_layout(request: Request):
    user = require_auth(request)
    with get_session() as s:
        db = s.query(User).filter_by(id=user.id).first()
        raw = db.deck_columns
        return {
            "columns": _sanitize_columns(raw or []),
            "configured": raw is not None,
        }


@deck_router.post("/deck/layout")
async def save_deck_layout(request: Request):
    user = require_active_auth(request)
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid body")
    columns = _sanitize_columns(body.get("columns"))
    with get_session() as s:
        db = s.query(User).filter_by(id=user.id).first()
        db.deck_columns = columns
        s.commit()
    return {"columns": columns}
