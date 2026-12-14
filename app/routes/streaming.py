import asyncio
import json
from collections.abc import AsyncGenerator

from fastapi import APIRouter, Request, WebSocket
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse

from app.core.auth import _decode_session_token
from app.core.eventbus import add_queue, add_ws, remove_queue, remove_ws
from app.core.mastodon_scopes import scope_allowed
from app.db.database import get_session
from app.models import MastodonAccessToken, Post
from app.routes.mastodon_api._common import _status_json

router = APIRouter()

# SSE 응답 헤더. `no-transform`은 Next.js(rewrite 프록시)나 nginx 같은 중간
# 프록시가 응답을 gzip으로 압축하지 않도록 한다. 압축 버퍼가 차면 그때까지
# 이벤트가 전달되지 않아, 스트리밍 클라이언트가 읽기 타임아웃으로 연결을
# 끊고 재연결을 반복하게 된다.
STREAM_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
}


@router.get("/api/v1/streaming/health")
async def streaming_health():
    """Mastodon streaming API health check."""
    return PlainTextResponse("OK")


def _verify_session_cookie(request: Request) -> bool:
    """Verify session cookie signature/expiry (HMAC-verified)."""
    token = request.cookies.get("session")
    if not token:
        return False
    return _decode_session_token(token) is not None


def _websocket_authorized(websocket: WebSocket) -> bool:
    """Authenticate a streaming WebSocket via session cookie or bearer token."""
    session_token = websocket.cookies.get("session")
    if session_token:
        return _decode_session_token(session_token) is not None
    access_token = websocket.query_params.get("access_token", "")
    auth_header = websocket.headers.get("authorization", "")
    if not access_token and auth_header.startswith("Bearer "):
        access_token = auth_header[7:]
    if not access_token:
        return False
    with get_session() as db:
        mat = db.query(MastodonAccessToken).filter_by(access_token=access_token).first()
        return bool(mat and mat.user_id is not None and scope_allowed(mat.scopes, "read"))


@router.get("/api/stream")
async def sse_stream(request: Request):
    if not _verify_session_cookie(request):
        return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    add_queue(q)
    async def event_gen() -> AsyncGenerator[str, None]:
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    payload = await asyncio.wait_for(q.get(), timeout=30)
                    yield payload
                except TimeoutError:
                    yield ":keepalive\n\n"
        finally:
            remove_queue(q)
    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=STREAM_HEADERS)


def _mastodon_status_payload(raw: str) -> dict | None:
    """Return a Mastodon status for an internal new_post event, if visible."""
    try:
        event = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(event, dict) or event.get("event") != "new_post":
        return None
    data = event.get("data")
    post_id = data.get("post_id") if isinstance(data, dict) else None
    if not isinstance(post_id, int):
        return None
    with get_session() as db:
        post = db.query(Post).filter_by(id=post_id).first()
        if not post:
            return None
        return _status_json(post, db)


def _mastodon_stream_message(raw: str) -> str | None:
    """Convert an internal new_post event into Mastodon WebSocket format."""
    status = _mastodon_status_payload(raw)
    if not status:
        return None
    return json.dumps(
        {"event": "update", "payload": json.dumps(status, default=str)},
        ensure_ascii=False,
    )


def _mastodon_sse_message(raw: str) -> str | None:
    """Convert an internal new_post event into Mastodon SSE format."""
    status = _mastodon_status_payload(raw)
    if not status:
        return None
    return f"event: update\ndata: {json.dumps(status, default=str, ensure_ascii=False)}\n\n"


def _http_stream_authorized(request: Request) -> bool:
    if _verify_session_cookie(request):
        return True
    access_token = request.query_params.get("access_token", "")
    auth_header = request.headers.get("authorization", "")
    if not access_token and auth_header.startswith("Bearer "):
        access_token = auth_header[7:]
    if not access_token:
        return False
    with get_session() as db:
        mat = db.query(MastodonAccessToken).filter_by(access_token=access_token).first()
        return bool(mat and mat.user_id is not None and scope_allowed(mat.scopes, "read"))


@router.get("/api/v1/streaming")
@router.get("/api/v1/streaming/")
async def http_stream(request: Request):
    if not _http_stream_authorized(request):
        return JSONResponse({"error": "The access token is invalid"}, status_code=401)
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    add_queue(q)

    async def event_gen() -> AsyncGenerator[str, None]:
        try:
            yield ":ok\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    raw = await asyncio.wait_for(q.get(), timeout=30)
                except TimeoutError:
                    yield ":keepalive\n\n"
                    continue
                message = _mastodon_sse_message(raw)
                if message:
                    yield message
        finally:
            remove_queue(q)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers=STREAM_HEADERS,
    )


@router.get("/api/v1/streaming/{stream:path}")
async def http_stream_path(request: Request, stream: str):
    if not _http_stream_authorized(request):
        return JSONResponse({"error": "The access token is invalid"}, status_code=401)
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    add_queue(q)

    async def event_gen() -> AsyncGenerator[str, None]:
        try:
            yield ":ok\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    raw = await asyncio.wait_for(q.get(), timeout=30)
                except TimeoutError:
                    yield ":keepalive\n\n"
                    continue
                message = _mastodon_sse_message(raw)
                if message:
                    yield message
        finally:
            remove_queue(q)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers=STREAM_HEADERS,
    )


@router.websocket("/api/v1/streaming/{stream:path}")
@router.websocket("/api/v1/streaming")
@router.websocket("/api/v1/streaming/")
async def websocket_stream(websocket: WebSocket):
    if not _websocket_authorized(websocket):
        await websocket.close(code=4001, reason="Unauthorized")
        return
    await websocket.accept()
    ws_id, ws_q = add_ws()
    try:
        while True:
            try:
                raw = await asyncio.wait_for(ws_q.get(), timeout=30)
                message = _mastodon_stream_message(raw)
                if message:
                    await websocket.send_text(message)
            except TimeoutError:
                await websocket.send_text(json.dumps({"event": "ping"}))
    except Exception:
        pass
    finally:
        remove_ws(ws_id)
