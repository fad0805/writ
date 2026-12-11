"""Timeline/feed endpoints extracted from _posts.py and _core.py."""
import asyncio
import datetime
import logging

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, require_active_auth, require_auth
from app.core.feed import _get_feed
from app.core.lists import get_list_boost_hidden_ids, get_list_member_ids, get_owned_list
from app.core.timeline_stream import add_post_stream, add_stream, remove_post_stream, remove_stream
from app.core.visibility import _can_view
from app.db.database import get_db, get_session
from app.models import Post

logger = logging.getLogger("writ.api.feed")

feed_router = APIRouter()

TIMELINE_LABELS = {
    "federated": "연합", "local": "로컬", "social": "소셜", "home": "홈",
}


def _parse_cursor(cursor: str | None):
    """'<created_at_iso>|<id>' 커서를 (datetime, id)로 복원한다. 파싱 실패 시 None."""
    if not cursor:
        return None
    try:
        ts, _, pid = cursor.rpartition("|")
        return datetime.datetime.fromisoformat(ts), int(pid)
    except (ValueError, TypeError):
        return None


@feed_router.get("/timeline/stream")
async def api_timeline_stream(
    request: Request,
    tl_type: str = "home",
    type_: str | None = Query(None, alias="type"),
    list_id: int | None = Query(None),
):
    if type_:
        tl_type = type_
    user = require_auth(request)
    if tl_type == "list":
        if list_id is None:
            return JSONResponse({"error": "list_id is required"}, status_code=400)
        with get_session() as s:
            get_owned_list(s, user, list_id)
    elif tl_type not in TIMELINE_LABELS:
        tl_type = "home"
    sid, q = add_stream(user.id, tl_type, list_id=list_id if tl_type == "list" else None)
    async def event_gen():
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    payload = await asyncio.wait_for(q.get(), timeout=30)
                    yield f"data: {payload}\n\n"
                except TimeoutError:
                    yield ":keepalive\n\n"
        finally:
            remove_stream(sid)
    return StreamingResponse(event_gen(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"})


@feed_router.get("/posts/{post_id}/stream")
async def api_post_stream(request: Request, post_id: int):
    user = get_current_user(request)
    if not user:
        return JSONResponse({"error": "Not authenticated"}, status_code=401)
    # 구독 시점에 가시성 검사: 비공개/DM/팔로워 전용 글은 권한 있는 사용자만
    # 구독할 수 있게 해서 임의 post_id 구독으로 글 존재가 새어나가는 것을 막는다.
    with get_session() as s:
        post = s.query(Post).get(post_id)
        if not post or not _can_view(post, user, s):
            return JSONResponse({"error": "Post not found"}, status_code=404)
    sid, q = add_post_stream(post_id)
    async def event_gen():
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    payload = await asyncio.wait_for(q.get(), timeout=30)
                    yield f"data: {payload}\n\n"
                except TimeoutError:
                    yield ":keepalive\n\n"
        finally:
            remove_post_stream(sid)
    return StreamingResponse(event_gen(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"})


@feed_router.get("/timeline/{tl_type}")
def api_timeline(request: Request, tl_type: str, limit: int = Query(10, le=100), offset: int = Query(0), cursor: str | None = Query(None), s: Session = Depends(get_db)):
    user = get_current_user(request)
    if not user:
        return JSONResponse({"error": "Not authenticated"}, status_code=401)
    if getattr(user, 'is_deactivated', False):
        return JSONResponse({"error": "Account deactivated"}, status_code=403)
    if tl_type not in TIMELINE_LABELS:
        tl_type = "home"
    feed, has_more, emojis, next_cursor = _get_feed(user, tl_type, s, limit=limit, offset=offset, cursor=_parse_cursor(cursor))
    return {"posts": feed, "timeline_type": tl_type, "has_more": has_more, "cursor": next_cursor, "_emojis": emojis}


@feed_router.get("/timeline/list/{list_id}")
def api_list_timeline(
    request: Request,
    list_id: str,
    limit: int = Query(10, le=100),
    offset: int = Query(0),
    cursor: str | None = Query(None),
    s: Session = Depends(get_db),
):
    user = require_active_auth(request)
    try:
        list_id_int = int(list_id)
    except (TypeError, ValueError):
        return JSONResponse({"error": "List not found"}, status_code=404)
    lst = get_owned_list(s, user, list_id_int)
    member_ids = get_list_member_ids(s, lst.id)
    hidden_boost_ids = get_list_boost_hidden_ids(s, lst.id)
    feed, has_more, emojis, next_cursor = _get_feed(
        user, "list", s,
        limit=limit,
        offset=offset,
        cursor=_parse_cursor(cursor),
        list_member_ids=member_ids,
        list_boost_hidden_ids=hidden_boost_ids,
    )
    return {
        "posts": feed,
        "timeline_type": "list",
        "list_id": lst.id,
        "has_more": has_more,
        "cursor": next_cursor,
        "_emojis": emojis,
    }
