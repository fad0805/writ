import asyncio
import json
from collections.abc import AsyncGenerator, Mapping

from fastapi import APIRouter, Request, WebSocket
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from sqlalchemy.orm import Session as SASession

from app.core.auth import _decode_session_token
from app.core.eventbus import add_queue, add_ws, remove_queue, remove_ws
from app.core.lists import get_list_boost_hidden_ids, get_list_member_ids
from app.core.mastodon_scopes import scope_allowed
from app.db.database import get_session
from app.models import Follow, LoginSession, MastodonAccessToken, Post, TagFollow, User, UserList
from app.routes.mastodon_api._common import _status_json
from app.utils.filter import _load_user_filters, should_deliver_post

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


def _active_stream_user(db: SASession, user_id: int) -> User | None:
    user = db.query(User).filter_by(id=user_id, is_remote=False).first()
    if not user:
        return None
    if user.is_suspended or user.is_frozen or user.is_deactivated:
        return None
    return user


def _viewer_id_from_session_token(session_token: str) -> int | None:
    decoded = _decode_session_token(session_token)
    if not decoded:
        return None
    session_key, _ = decoded
    with get_session() as db:
        login_session = db.query(LoginSession).filter_by(session_key=session_key).first()
        if not login_session:
            return None
        user = _active_stream_user(db, login_session.user_id)
        return user.id if user else None


def _viewer_id_from_access_token(access_token: str) -> int | None:
    if not access_token:
        return None
    with get_session() as db:
        mat = db.query(MastodonAccessToken).filter_by(access_token=access_token).first()
        if not mat or mat.user_id is None or not scope_allowed(mat.scopes, "read"):
            return None
        user = _active_stream_user(db, mat.user_id)
        return user.id if user else None


def _http_stream_viewer_id(request: Request) -> int | None:
    session_token = request.cookies.get("session")
    if session_token:
        viewer_id = _viewer_id_from_session_token(session_token)
        if viewer_id is not None:
            return viewer_id
    access_token = request.query_params.get("access_token", "")
    auth_header = request.headers.get("authorization", "")
    if not access_token and auth_header.startswith("Bearer "):
        access_token = auth_header[7:]
    return _viewer_id_from_access_token(access_token)


def _websocket_viewer_id(websocket: WebSocket) -> int | None:
    session_token = websocket.cookies.get("session")
    if session_token:
        viewer_id = _viewer_id_from_session_token(session_token)
        if viewer_id is not None:
            return viewer_id
    access_token = websocket.query_params.get("access_token", "")
    auth_header = websocket.headers.get("authorization", "")
    if not access_token and auth_header.startswith("Bearer "):
        access_token = auth_header[7:]
    return _viewer_id_from_access_token(access_token)


@router.get("/api/stream")
async def sse_stream(request: Request):
    if not _verify_session_cookie(request):
        return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    add_queue(q)
    async def event_gen() -> AsyncGenerator[str]:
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


def _normalize_stream(path_stream: str | None, query_stream: str | None) -> str:
    """요청한 Mastodon 스트림 이름을 정규화한다.

    `/api/v1/streaming/public/local` 경로와 `stream=public:local` 쿼리 표기를
    모두 `public/local`로 통일한다. 스트림이 지정되지 않으면 홈 타임라인(user)으로
    간주한다.
    """
    raw = (path_stream or query_stream or "user").strip().strip("/")
    raw = raw.replace(":", "/").lower()
    return raw or "user"


def _home_matches_post(post: Post, db: SASession, viewer: User) -> bool:
    following_ids = {
        row[0]
        for row in db.query(Follow.following_id).filter_by(
            follower_id=viewer.id, accepted=True
        )
    }
    following_ids.add(viewer.id)
    followed_tag_ids = {
        row[0]
        for row in db.query(TagFollow.tag_id).filter_by(
            user_id=viewer.id, target_type="post"
        )
    }
    filter_ctx = _load_user_filters(db, viewer)
    return should_deliver_post(
        post, db, viewer, "home", following_ids, filter_ctx,
        followed_tag_ids=followed_tag_ids,
    )


def _public_matches_post(
    post: Post,
    db: SASession,
    viewer: User | None,
    stream: str,
    params: Mapping[str, str],
) -> bool:
    if post.is_deleted or post.boost_of_id is not None or post.visibility != "public":
        return False
    author = post.author
    if not author or author.is_suspended:
        return False
    segments = stream.split("/")
    only_media = "media" in segments or str(params.get("only_media", "")).lower() in ("1", "true")
    if only_media and not post.media_attachments:
        return False
    if "local" in segments and author.is_remote:
        return False
    if "remote" in segments and not author.is_remote:
        return False
    if viewer is not None:
        filter_ctx = _load_user_filters(db, viewer)
        tl_type = "local" if "local" in segments else "federated"
        if not should_deliver_post(post, db, viewer, tl_type, [], filter_ctx):
            return False
    return True


def _hashtag_matches_post(
    post: Post,
    db: SASession,
    viewer: User | None,
    stream: str,
    params: Mapping[str, str],
) -> bool:
    tag = (params.get("tag") or "").strip().lower().lstrip("#")
    if not tag or post.is_deleted or post.visibility not in ("public", "home"):
        return False
    if not any((t.name or "").lower() == tag for t in (post.tag_list or [])):
        return False
    if stream.endswith("/local") and post.author and post.author.is_remote:
        return False
    if viewer is not None:
        filter_ctx = _load_user_filters(db, viewer)
        if not should_deliver_post(post, db, viewer, "federated", [], filter_ctx):
            return False
    return True


def _list_matches_post(
    post: Post,
    db: SASession,
    viewer: User,
    params: Mapping[str, str],
) -> bool:
    try:
        list_id = int(params.get("list", ""))
    except (TypeError, ValueError):
        return False
    lst = db.query(UserList).filter_by(id=list_id, user_id=viewer.id).first()
    if not lst:
        return False
    member_ids = get_list_member_ids(db, lst.id)
    if not member_ids or post.author_id not in member_ids:
        return False
    if post.is_deleted or post.visibility not in ("public", "home", "followers"):
        return False
    if post.in_reply_to_id:
        parent = db.query(Post).filter_by(id=post.in_reply_to_id).first()
        allowed_parent_authors = member_ids | {viewer.id}
        if not parent or parent.author_id not in allowed_parent_authors:
            return False
    filter_ctx = _load_user_filters(db, viewer)
    filter_ctx["boost_hidden_ids"] = set(filter_ctx["boost_hidden_ids"]) | get_list_boost_hidden_ids(db, lst.id)
    return should_deliver_post(post, db, viewer, "list", member_ids, filter_ctx)


def _stream_matches_post(
    post: Post,
    db: SASession,
    viewer: User | None,
    stream: str,
    params: Mapping[str, str],
) -> bool:
    if stream in ("user", "home"):
        return viewer is not None and _home_matches_post(post, db, viewer)
    if stream == "direct":
        if viewer is None or post.visibility != "mention":
            return False
        return post.author_id == viewer.id or viewer.id in (post.mentioned_user_ids or [])
    if stream.startswith("public") and (stream == "public" or stream.startswith("public/")):
        return _public_matches_post(post, db, viewer, stream, params)
    if stream == "hashtag" or stream.startswith("hashtag/"):
        return _hashtag_matches_post(post, db, viewer, stream, params)
    if stream == "list":
        return viewer is not None and _list_matches_post(post, db, viewer, params)
    return False


def _new_post_id_from_event(raw: str) -> int | None:
    """Extract post_id from an internal new_post event.

    WebSocket queues receive the event as JSON (`{"event": ..., "data": ...}`),
    while SSE queues receive the preformatted `event: ...\\ndata: ...` text.
    """
    try:
        event = json.loads(raw)
    except (TypeError, ValueError):
        event_name = None
        data_line = None
        for line in raw.splitlines():
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_line = line[5:].strip()
        if event_name != "new_post" or not data_line:
            return None
        try:
            data = json.loads(data_line)
        except (TypeError, ValueError):
            return None
    else:
        if not isinstance(event, dict) or event.get("event") != "new_post":
            return None
        data = event.get("data")
    post_id = data.get("post_id") if isinstance(data, dict) else None
    return post_id if isinstance(post_id, int) else None


def _mastodon_status_payload(
    raw: str,
    viewer_id: int | None = None,
    stream: str = "user",
    params: Mapping[str, str] | None = None,
) -> dict | None:
    """Return a Mastodon status for an internal new_post event, if it belongs to the stream."""
    post_id = _new_post_id_from_event(raw)
    if post_id is None:
        return None
    with get_session() as db:
        viewer = db.query(User).filter_by(id=viewer_id).first() if viewer_id is not None else None
        if viewer_id is not None and viewer is None:
            return None
        post = db.query(Post).filter_by(id=post_id).first()
        if not post:
            return None
        if not _stream_matches_post(post, db, viewer, stream, params or {}):
            return None
        return _status_json(post, db, viewer=viewer)


def _mastodon_stream_message(
    raw: str,
    viewer_id: int | None = None,
    stream: str = "user",
    params: Mapping[str, str] | None = None,
) -> str | None:
    """Convert an internal new_post event into Mastodon WebSocket format."""
    status = _mastodon_status_payload(raw, viewer_id, stream, params)
    if not status:
        return None
    return json.dumps(
        {"event": "update", "payload": json.dumps(status, default=str)},
        ensure_ascii=False,
    )


def _mastodon_sse_message(
    raw: str,
    viewer_id: int | None = None,
    stream: str = "user",
    params: Mapping[str, str] | None = None,
) -> str | None:
    """Convert an internal new_post event into Mastodon SSE format."""
    status = _mastodon_status_payload(raw, viewer_id, stream, params)
    if not status:
        return None
    return f"event: update\ndata: {json.dumps(status, default=str, ensure_ascii=False)}\n\n"


async def _mastodon_http_stream(request: Request, path_stream: str | None):
    viewer_id = _http_stream_viewer_id(request)
    if viewer_id is None:
        return JSONResponse({"error": "The access token is invalid"}, status_code=401)
    stream = _normalize_stream(path_stream, request.query_params.get("stream"))
    params = dict(request.query_params)
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    add_queue(q)

    async def event_gen() -> AsyncGenerator[str]:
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
                message = _mastodon_sse_message(raw, viewer_id, stream, params)
                if message:
                    yield message
        finally:
            remove_queue(q)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers=STREAM_HEADERS,
    )


@router.get("/api/v1/streaming")
@router.get("/api/v1/streaming/")
async def http_stream(request: Request):
    return await _mastodon_http_stream(request, None)


@router.get("/api/v1/streaming/{stream:path}")
async def http_stream_path(request: Request, stream: str):
    return await _mastodon_http_stream(request, stream)


# 반쯤 끊긴 WebSocket 클라이언트가 send_text에서 무한 대기하면 큐와 구독이
# 영원히 남는다. 전송에도 타임아웃을 둬서 죽은 연결을 정리한다.
_WS_SEND_TIMEOUT = 10.0


async def _ws_send_text(websocket: WebSocket, text: str):
    await asyncio.wait_for(websocket.send_text(text), timeout=_WS_SEND_TIMEOUT)


@router.websocket("/api/v1/streaming/{stream:path}")
@router.websocket("/api/v1/streaming")
@router.websocket("/api/v1/streaming/")
async def websocket_stream(websocket: WebSocket):
    viewer_id = _websocket_viewer_id(websocket)
    if viewer_id is None:
        await websocket.close(code=4001, reason="Unauthorized")
        return
    stream = _normalize_stream(
        websocket.path_params.get("stream"),
        websocket.query_params.get("stream"),
    )
    params = dict(websocket.query_params)
    await websocket.accept()
    ws_id, ws_q = add_ws()
    try:
        while True:
            try:
                raw = await asyncio.wait_for(ws_q.get(), timeout=30)
            except TimeoutError:
                await _ws_send_text(websocket, json.dumps({"event": "ping"}))
                continue
            message = _mastodon_stream_message(raw, viewer_id, stream, params)
            if message:
                await _ws_send_text(websocket, message)
    except Exception:
        pass
    finally:
        remove_ws(ws_id)
