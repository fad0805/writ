"""Post creation endpoint extracted from _posts.py."""
import asyncio
import contextlib
import json
import logging
import os
import secrets
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse

from fastapi import APIRouter, Form, HTTPException, Request

from app.config.settings import BASE_URL, MAX_POST_LENGTH
from app.core.activitypub import _ap_fetch, _fetch_and_save_ap_object
from app.core.auth import require_active_auth
from app.core.broadcast import _broadcast_timeline
from app.core.eventbus import broadcast
from app.core.feed import _broadcast_federation
from app.core.push import send_push_to_user
from app.core.threads import BacklogFull, BoundedThreadPoolExecutor
from app.core.timeline_stream import broadcast_notif_sound, broadcast_refresh_notifs
from app.db.database import get_session
from app.db.mention_resolver import resolve_handles_to_ids
from app.models import Notification, Post, User
from app.serializers import _post_json
from app.utils.content_parser import extract_mentions, process_post_content
from app.utils.post import _sync_post_tags

logger = logging.getLogger("writ.api.post_create")

post_create_router = APIRouter()

# 글/답글 작성용 전용 executor. 리모트 inbox 처리(handle_inbox)와 기본 풀을
# 공유하지 않아, 리모트 활동 폭주 시에도 작성 요청이 뒤에서 대기하지 않는다.
# 워커 수와 대기 큐를 모두 제한해 폭주 시 요청을 503으로 되돌린다.
_post_create_executor = BoundedThreadPoolExecutor(
    max_workers=max(4, min(8, (os.cpu_count() or 1) + 1)),
    queue_size=200,
    thread_name_prefix="post-create",
)

# 작성 후 알림/타임라인 브로드캐스트 같은 로컬 후속 작업용 executor.
# 작성 요청 executor와 분리해 후속 작업이 게시 응답을 막지 않게 한다.
_post_followup_executor = BoundedThreadPoolExecutor(
    max_workers=max(4, min(8, (os.cpu_count() or 1) + 1)),
    queue_size=500,
    thread_name_prefix="post-followup",
)

# 멘션 해석/연합 전송은 리모트 서버 응답을 기다리는 네트워크 I/O가 길 수 있어
# 별도 executor로 격리한다. 리모트 지연이 게시 요청/로컬 후속 작업을 막지 않는다.
_post_federation_executor = BoundedThreadPoolExecutor(
    max_workers=2,
    queue_size=500,
    thread_name_prefix="post-federation",
)


def _submit_post_followup(fn, *args, **kwargs):
    """작성 완료 후 로컬 작업은 글이 이미 저장됐으므로 큐가 찼으면 드롭한다."""
    try:
        _post_followup_executor.submit(fn, *args, **kwargs)
    except BacklogFull:
        logger.warning("Post-followup backlog full, dropping %s", getattr(fn, "__name__", fn))


def _submit_federation_followup(fn, *args, **kwargs):
    try:
        _post_federation_executor.submit(fn, *args, **kwargs)
    except BacklogFull:
        logger.warning("Post-federation backlog full, dropping %s", getattr(fn, "__name__", fn))


def _validate_media_url(url: str) -> bool:
    if not url or not isinstance(url, str):
        return False
    parsed = urlparse(url)
    if parsed.scheme not in ("https", ""):
        return False
    if parsed.scheme == "javascript" or parsed.scheme == "data":
        return False
    path = parsed.path.lower()
    allowed_ext = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp4", ".webm", ".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg"}
    ext = os.path.splitext(path)[1]
    return ext in allowed_ext


@post_create_router.post("/posts")
async def api_create_post(
    request: Request,
    content: str = Form(""),
    summary: str = Form(""),
    visibility: str = Form("public"),
    parent_id: int = Form(None),
    dm_target_id: int = Form(None),
    share_url: str = Form(""),
    media_attachments: str = Form("[]"),
    is_sensitive: bool = Form(False),
    poll_options: str = Form(""),
    poll_expires_in: int = Form(60),
    link_preview: str = Form(""),
):
    user = require_active_auth(request)
    loop = asyncio.get_running_loop()
    try:
        return await loop.run_in_executor(
            _post_create_executor, _do_create_post,
            user.id, user.is_limited, getattr(user, 'is_sensitive', False),
            content, summary, visibility, parent_id,
            dm_target_id, share_url, media_attachments, is_sensitive,
            poll_options, poll_expires_in, link_preview,
        )
    except BacklogFull:
        raise HTTPException(status_code=503, detail="Server busy") from None


def _do_create_post(
    user_id, user_limited, user_sensitive, content, summary, visibility, parent_id,
    dm_target_id, share_url, media_attachments, is_sensitive,
    poll_options, poll_expires_in, link_preview,
):
    started = time.perf_counter()
    quote_of_ap_id = ""
    quote_of_id = None
    pending_quote_url = None
    if share_url:
        with get_session() as _qs:
            local = _qs.query(Post).filter(Post.ap_id == share_url).first()
            if local:
                quote_of_ap_id = local.ap_id
                quote_of_id = local.id
            else:
                pending_quote_url = share_url
    content_html = process_post_content(content, None)
    mentions = extract_mentions(content, None)
    mentioned_handles = [m["handle"] for m in mentions]
    mentioned_ids = resolve_handles_to_ids(mentioned_handles, resolve_remote=False)
    if dm_target_id:
        mentioned_ids.append(dm_target_id)
    mentioned_ids = list(set(mentioned_ids))

    try:
        media_list_check = json.loads(media_attachments) if media_attachments else []
    except Exception:
        media_list_check = []
    has_media = isinstance(media_list_check, list) and len(media_list_check) > 0

    if not content_html.strip() and not poll_options and not has_media:
        raise HTTPException(status_code=400, detail="Content cannot be empty")
    total_len = len(content) + len(summary)
    if total_len > MAX_POST_LENGTH:
        raise HTTPException(status_code=400, detail=f"Total length exceeds {MAX_POST_LENGTH}")
    if visibility not in ("public", "home", "followers", "mention"):
        visibility = "public"

    if user_limited and visibility == "public":
        visibility = "home"

    if parent_id:
        vis_order = {"public": 0, "home": 1, "followers": 2, "mention": 3}
        with get_session() as _s:
            parent_post = _s.query(Post).filter_by(id=parent_id).first()
            if parent_post:
                parent_vis = parent_post.visibility or "public"
                if vis_order.get(parent_vis, 0) > vis_order.get(visibility, 0):
                    visibility = parent_vis

    db_started = time.perf_counter()
    with get_session() as s:
        _author = s.query(User).filter_by(id=user_id).first()
        if not _author:
            raise HTTPException(status_code=404, detail="User not found")
        post_number = secrets.token_hex(4)
        author_is_sensitive = user_sensitive
        if parent_id:
            _parent_exists = s.query(Post.id).filter_by(id=parent_id).first()
            if not _parent_exists:
                raise HTTPException(status_code=404, detail="부모 게시글이 삭제되었습니다.")
        post = Post(
            author_id=user_id,
            content=content_html,
            summary=summary,
            visibility=visibility,
            in_reply_to_id=parent_id,
            mentioned_user_ids=mentioned_ids,
            number=post_number,
            ap_id="",
            is_dm=bool(dm_target_id),
            is_sensitive=is_sensitive or author_is_sensitive,
            quote_of_ap_id=quote_of_ap_id,
            quote_of_id=quote_of_id,
        )
        if link_preview:
            with contextlib.suppress(json.JSONDecodeError, TypeError):
                post.link_preview = json.loads(link_preview)
        try:
            media = json.loads(media_attachments)
            if isinstance(media, list):
                cleaned = []
                for m in media[:16]:
                    if isinstance(m, str):
                        if _validate_media_url(m):
                            cleaned.append({"url": m, "type": "image", "alt": ""})
                    elif isinstance(m, dict) and _validate_media_url(m.get("url", "")):
                        cleaned.append({"url": m["url"], "type": m.get("type", "image"), "alt": m.get("alt", "")})
                post.media_attachments = cleaned
        except (json.JSONDecodeError, TypeError):
            pass
        if poll_options:
            try:
                opts = json.loads(poll_options)
                if isinstance(opts, list) and 2 <= len(opts) <= 10 and all(isinstance(o, str) and o.strip() for o in opts):
                    now = datetime.now(UTC)
                    expires_at = (now + timedelta(minutes=poll_expires_in)).isoformat() if poll_expires_in > 0 else None
                    post.poll_data = {
                        "options": [{"text": o.strip(), "votes_count": 0} for o in opts],
                        "expires_at": expires_at,
                    }
            except (json.JSONDecodeError, TypeError):
                pass
        s.add(post)
        s.flush()
        post.ap_id = f"{BASE_URL}/@{_author.username}/{post.number}"
        _sync_post_tags(post, s)
        if parent_id:
            parent = s.query(Post).filter_by(id=parent_id).first()
            if parent:
                post.in_reply_to_ap_id = parent.ap_id or ""
        s.commit()
        _db_elapsed = time.perf_counter() - db_started
        if _db_elapsed > 1.0:
            logger.warning(
                "post-create slow DB phase: %.2fs (user=%s post=%s)",
                _db_elapsed, user_id, post.id,
            )

        def _create_notifications_and_broadcast():
            try:
                with get_session() as ns:
                    mentioned_notified = set()
                    for mu_id in mentioned_ids:
                        if mu_id != user_id:
                            notif = Notification(user_id=mu_id, from_user_id=user_id, notification_type="mention", post_id=post.id)
                            ns.add(notif)
                            mentioned_notified.add(mu_id)
                    if parent_id:
                        parent = ns.query(Post).filter_by(id=parent_id).first()
                        if parent and parent.author_id != user_id and parent.author_id not in mentioned_notified:
                            notif = Notification(user_id=parent.author_id, from_user_id=user_id, notification_type="reply", post_id=post.id)
                            ns.add(notif)
                    ns.commit()

                for mu_id in mentioned_ids:
                    if mu_id != user_id:
                        send_push_to_user(mu_id, "mention", _author.username, post.id)
                        broadcast_notif_sound(mu_id)
                        broadcast_refresh_notifs(mu_id)
                if parent_id:
                    with get_session() as ps:
                        parent = ps.query(Post).filter_by(id=parent_id).first()
                    if parent and parent.author_id != user_id and parent.author_id not in [mid for mid in mentioned_ids if mid != user_id]:
                        send_push_to_user(parent.author_id, "reply", _author.username, post.id)
                        broadcast_notif_sound(parent.author_id)
                        broadcast_refresh_notifs(parent.author_id)
            except Exception as e:
                logger.error("Failed to create notifications: %s", e, exc_info=True)

        _submit_post_followup(_create_notifications_and_broadcast)

        def _resolve_remote_mentions_and_federate():
            try:
                if pending_quote_url:
                    try:
                        with get_session() as _qs:
                            _signer = _qs.query(User).get(user_id)
                        if _signer:
                            data = _ap_fetch(pending_quote_url, _signer)
                            if data:
                                obj = data.get("object", data)
                                if obj.get("type") in ("Note", "Article"):
                                    result = _fetch_and_save_ap_object(obj, _signer)
                                    if result:
                                        with get_session() as uqs:
                                            uqs.query(Post).filter_by(id=post.id).update({
                                                "quote_of_ap_id": result.ap_id, "quote_of_id": result.id
                                            })
                                            uqs.commit()
                    except Exception:
                        pass
                full_ids = resolve_handles_to_ids(mentioned_handles)
                if full_ids != mentioned_ids:
                    with get_session() as s:
                        s.query(Post).filter_by(id=post.id).update({"mentioned_user_ids": full_ids})
                        s.commit()
            except Exception as e:
                logger.error("Failed to resolve remote mentions: %s", e)
            _broadcast_federation(user_id, post.id, visibility, content)

        _submit_federation_followup(_resolve_remote_mentions_and_federate)

        try:
            broadcast("new_post", {"post_id": post.id, "author_id": user_id})
        except Exception as e:
            logger.error("Failed to broadcast new_post event: %s", e, exc_info=True)

        json_started = time.perf_counter()
        # 새 글 작성 직후에는 좋아요/부스트/북마크/리액션/카운트가 모두 비어 있고
        # 인용 글도 아직 연결 전인 경우가 대부분이라, 불필요한 조회 쿼리를 생략한다.
        if quote_of_id is None and quote_of_ap_id == "":
            pj = _post_json(
                post, s, _author,
                _liked_ids=set(), _boosted_ids=set(), _bookmarked_ids=set(),
                _counts_map={post.id: {}}, _reactions_map={post.id: {}},
            )
        else:
            pj = _post_json(post, s, _author)
        _json_elapsed = time.perf_counter() - json_started
        if _json_elapsed > 1.0:
            logger.warning(
                "post-create slow serialize phase: %.2fs (user=%s post=%s)",
                _json_elapsed, user_id, post.id,
            )
        _submit_post_followup(_broadcast_timeline, pj, user_id, visibility)
        _total_elapsed = time.perf_counter() - started
        if _total_elapsed > 3.0:
            logger.warning(
                "post-create slow total: %.2fs (user=%s post=%s, db=%.2fs, json=%.2fs)",
                _total_elapsed, user_id, post.id, _db_elapsed, _json_elapsed,
            )
        return pj
