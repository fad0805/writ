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
}
MAX_COLUMNS = 20


def _sanitize_columns(raw: object) -> list[dict]:
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="columns must be an array")
    columns: list[dict] = []
    seen: set[str] = set()
    for item in raw:
        if isinstance(item, str):
            kind = item
            tag = None
        elif isinstance(item, dict):
            kind = item.get("kind")
            tag = item.get("tag")
        else:
            continue
        if not isinstance(kind, str) or kind not in ALLOWED_KINDS or kind in seen:
            continue
        seen.add(kind)
        column = {"kind": kind}
        if kind == "tag" and isinstance(tag, str):
            tag_name = tag.strip().lstrip("#").lower()
            if tag_name:
                column["tag"] = tag_name[:128]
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
