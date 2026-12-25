import base64
import datetime
import hashlib
import json
import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

import httpx
from sqlalchemy.orm import Session, selectinload

from app.config.settings import BASE_URL, SECRET_KEY
from app.core.federation import federation_allowed
from app.core.threads import spawn
from app.db.database import get_session
from app.models import Follow, PendingDelivery, Post, SeriesFollow, User
from app.utils.crypto import get_private_key, sign_string
from app.utils.http import validate_url
from app.utils.to_ap_series import series_ap_id, series_key_id
from app.utils.to_ap_serializer import to_ap_actor

logger = logging.getLogger("writ.activitypub")


def _send_accept(actor_url: str, activity_id: str, target: User, follower: User | None = None):
    inbox = follower.inbox_url if follower and follower.inbox_url else (actor_url.rstrip("/") + "/inbox")
    accept = {
        "@context": "https://www.w3.org/ns/activitystreams",
        "id": f"{target.actor_uri()}#accepts/{activity_id.split('/')[-1]}",
        "type": "Accept",
        "actor": target.actor_uri(),
        "object": {
            "id": activity_id,
            "type": "Follow",
            "actor": actor_url,
            "object": target.actor_uri(),
        },
    }
    _post_to_inbox(inbox, accept, target)  # type: ignore[arg-type]


def _send_reject(inbox_url: str, activity_id: str, target: User, follower_actor_url: str = ""):
    reject = {
        "@context": "https://www.w3.org/ns/activitystreams",
        "id": f"{target.actor_uri()}#rejects/{activity_id.split('/')[-1]}",
        "type": "Reject",
        "actor": target.actor_uri(),
        "object": {
            "id": activity_id,
            "type": "Follow",
            "actor": follower_actor_url or inbox_url,
            "object": target.actor_uri(),
        },
    }
    _post_to_inbox(inbox_url, reject, target)


def _send_series_accept(
    series,
    activity_id: str,
    follower_actor_url: str,
    follower_inbox: str,
    private_key: str,
):
    series_id = series_ap_id(series)
    accept = {
        "@context": "https://www.w3.org/ns/activitystreams",
        "id": f"{series_id}#accepts/{activity_id.split('/')[-1]}",
        "type": "Accept",
        "actor": series_id,
        "object": {
            "id": activity_id,
            "type": "Follow",
            "actor": follower_actor_url,
            "object": series_id,
        },
    }
    _post_to_inbox(
        follower_inbox,
        accept,
        None,
        private_key=private_key,
        actor_uri=series_id,
        key_id=series_key_id(series),
        sender_id=series.author_id,
    )


def _send_delete_post(post: Post, sender: User):
    note_id = post.ap_id
    delete = {
        "@context": "https://www.w3.org/ns/activitystreams",
        "id": f"{sender.actor_uri()}/deletes/{post.id}",
        "type": "Delete",
        "actor": sender.actor_uri(),
        "to": ["https://www.w3.org/ns/activitystreams#Public"],
        "object": {
            "type": "Note",
            "id": note_id,
            "attributedTo": sender.actor_uri()
        }
    }
    try:
        broadcast_to_followers(sender, delete)
    except Exception as e:
        logger.error("Failed to broadcast Delete: %s", e, exc_info=True)
    # Also send Delete directly to parent author's inbox for remote replies
    if post.in_reply_to_ap_id:
        try:
            with get_session() as s:
                parent = s.query(Post).filter_by(ap_id=post.in_reply_to_ap_id).first()
                if parent and parent.author and parent.author.is_remote:
                    inbox = parent.author.shared_inbox_url or parent.author.inbox_url
                    if inbox:
                        _post_to_inbox(inbox, delete, sender)
        except Exception as e:
            logger.error("Failed to send Delete to parent author: %s", e, exc_info=True)


def _send_flag(reporter: User, target_type: str, target_obj, reason: str, rule_ids: list | None = None):
    if target_type == "post":
        object_id = target_obj.ap_id
        target_actor_uri = target_obj.author.actor_uri()
    elif target_type in ("novel", "episode"):
        return
    else:
        return
    content = reason
    if rule_ids:
        rules_text = ", ".join(str(rid) for rid in rule_ids)
        content = f"[Rules violated: {rules_text}] {reason}"
    flag = {
        "@context": "https://www.w3.org/ns/activitystreams",
        "id": f"{reporter.actor_uri()}/flags/{target_obj.id}",
        "type": "Flag",
        "actor": reporter.actor_uri(),
        "object": [target_actor_uri, object_id],
        "content": content,
    }
    author = target_obj.author
    inbox = author.inbox_url or (author.actor_uri().rstrip("/") + "/inbox")
    if inbox:
        _post_to_inbox(inbox, flag, reporter)
    else:
        logger.warning("_send_flag: no inbox for %s", author.actor_uri())
        raise ValueError(f"No inbox for {author.actor_uri()}")


def _deliver_sync_with_error(inbox_url: str, body: bytes, headers: dict) -> tuple[bool, str]:
    """전달 시도. 실패 원인을 문자열로 함께 반환해 last_error 기록에 쓴다."""
    last_error = ""
    for attempt in range(3):
        try:
            resp = httpx.post(inbox_url, content=body, headers=headers, timeout=15)
            if resp.is_success:
                return True, ""
            last_error = f"HTTP {resp.status_code}"
            if resp.status_code in (400, 401, 403, 404, 405, 410, 422):
                return False, last_error
        except Exception as e:
            last_error = f"{type(e).__name__}: {e}"
            if attempt < 2:
                time.sleep(2 ** attempt)
    return False, last_error or "unknown error"


def _deliver_sync(inbox_url: str, body: bytes, headers: dict) -> bool:
    ok, _error = _deliver_sync_with_error(inbox_url, body, headers)
    return ok


def _post_to_inbox(
    inbox_url: str,
    activity: dict,
    sender: User | None = None,
    *,
    private_key: str | None = None,
    actor_uri: str | None = None,
    key_id: str | None = None,
    sender_id: int | None = None,
):
    if not validate_url(inbox_url):
        return
    body = json.dumps(activity, ensure_ascii=True, sort_keys=True).encode("utf-8")
    logger.debug("outbound body length=%s", len(body))
    digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
    digest_header = f"SHA-256={digest}" # 공백 없음 확인
    now = datetime.datetime.now(datetime.UTC).replace(microsecond=0)
    date = now.strftime("%a, %d %b %Y %H:%M:%S GMT")

    parsed = urlparse(inbox_url)
    path = parsed.path or "/"
    logger.debug("outbound to host=%s", parsed.netloc)
    signed_string = (
        f"(request-target): post {path}\n"
        f"host: {parsed.netloc}\n"
        f"date: {date}\n"
        f"digest: {digest_header}"
    )
    logger.debug("outbound signed string: %r", signed_string)

    if private_key is None:
        if sender is None:
            raise ValueError("private_key or sender is required")
        private_key = get_private_key(sender, SECRET_KEY)
    signing_actor = actor_uri or (sender.actor_uri() if sender else "")
    if not signing_actor:
        raise ValueError("actor_uri or sender is required")
    signing_key_id = key_id or f"{signing_actor}#main-key"
    signature = sign_string(signed_string, private_key)
    signature_header = (
        f'keyId="{signing_key_id}",'
        f'algorithm="rsa-sha256",'
        f'headers="(request-target) host date digest",'
        f'signature="{signature}"'
    )

    headers = {
        "Content-Type": "application/activity+json",
        "Signature": signature_header,
        "Date": date,
        "Digest": digest_header,
        "Host": parsed.netloc,
    }

    # Immediate delivery attempt with inline retry
    if _deliver_sync(inbox_url, body, headers):
        return

    if sender is None and sender_id is None:
        logger.error("Delivery failed and no sender is available for retry queue: %s", inbox_url)
        return

    # Queue for background retry if immediate delivery fails
    with get_session() as session:
        session.add(PendingDelivery(
            inbox_url=inbox_url,
            activity_json=json.dumps(activity, ensure_ascii=True, sort_keys=True),
            sender_id=sender_id if sender_id is not None else sender.id,
            actor_uri=signing_actor,
            status="pending",
        ))
        session.commit()


def _post_to_inboxes(
    inbox_urls,
    activity: dict,
    user: User | None = None,
    max_workers: int = 10,
    *,
    private_key: str | None = None,
    actor_uri: str | None = None,
    key_id: str | None = None,
    sender_id: int | None = None,
):
    """Deliver an activity to multiple inboxes in parallel."""
    inboxes = [u for u in dict.fromkeys(inbox_urls) if validate_url(u)]
    if not inboxes:
        return
    if len(inboxes) == 1:
        _post_to_inbox(
            inboxes[0], activity, user,
            private_key=private_key, actor_uri=actor_uri, key_id=key_id,
            sender_id=sender_id,
        )
        return
    with ThreadPoolExecutor(max_workers=min(max_workers, len(inboxes))) as executor:
        futures = {
            executor.submit(
                _post_to_inbox, inbox, activity, user,
                private_key=private_key, actor_uri=actor_uri, key_id=key_id,
                sender_id=sender_id,
            ): inbox
            for inbox in inboxes
        }
        for future, inbox in futures.items():
            try:
                future.result()
            except Exception as e:
                logger.error("Failed to deliver to %s: %s", inbox, e, exc_info=True)


def send_to_shared_inbox(user: User, activity: dict):
    with get_session() as session:
        followers = session.query(Follow).options(
            selectinload(Follow.following)
        ).filter(
            Follow.follower_id == user.id,
            Follow.following.has(is_remote=True),
        ).all()

        inboxes = set()
        for f in followers:
            target = f.following
            inbox = target.shared_inbox_url or target.inbox_url
            if not inbox:
                continue
            if inbox in inboxes:
                continue
            inboxes.add(inbox)
    _post_to_inboxes(inboxes, activity, user)


def _remote_follower_inboxes(user_id: int, *, writ_only: bool = False) -> set[str]:
    with get_session() as session:
        query = session.query(Follow).options(
            selectinload(Follow.follower)
        ).filter(
            Follow.following_id == user_id,
            Follow.follower.has(is_remote=True),
        )
        if writ_only:
            query = query.filter(Follow.follower.has(supports_series=True))
        followers = query.all()

        inboxes = set()
        for f in followers:
            inbox = f.follower.shared_inbox_url or f.follower.inbox_url
            if not inbox:
                continue
            if inbox in inboxes:
                continue
            domain = urlparse(inbox).hostname or ""
            if not federation_allowed(domain):
                continue
            inboxes.add(inbox)
    return inboxes


def broadcast_to_followers(user: User, activity: dict):
    _post_to_inboxes(_remote_follower_inboxes(user.id), activity, user)


def _series_follower_inboxes(series_id: int) -> set[str]:
    with get_session() as session:
        follows = session.query(SeriesFollow).options(
            selectinload(SeriesFollow.user)
        ).filter(
            SeriesFollow.novel_id == series_id,
            SeriesFollow.accepted == True,
            SeriesFollow.user.has(is_remote=True),
            SeriesFollow.user.has(supports_series=True),
        ).all()
        inboxes = set()
        for follow in follows:
            user = follow.user
            if not user:
                continue
            inbox = user.shared_inbox_url or user.inbox_url
            if not inbox:
                continue
            domain = urlparse(inbox).hostname or ""
            if not federation_allowed(domain):
                continue
            inboxes.add(inbox)
    return inboxes


def broadcast_to_followers_as(
    user_id: int,
    activity: dict,
    *,
    private_key: str,
    actor_uri: str,
    key_id: str | None = None,
    series_id: int | None = None,
):
    """작성자 팔로워와 시리즈 팔로워에게 다른 액터 명의로 전달한다."""
    inboxes = _remote_follower_inboxes(user_id, writ_only=True)
    if series_id is not None:
        inboxes |= _series_follower_inboxes(series_id)
    _post_to_inboxes(
        inboxes,
        activity,
        None,
        private_key=private_key,
        actor_uri=actor_uri,
        key_id=key_id,
        sender_id=user_id,
    )


def _author_inbox(post: Post) -> str | None:
    """Inbox URL to notify the post author about interactions."""
    return post.author.shared_inbox_url or post.author.inbox_url


def _undo_like_activity(user: User, post: Post, reaction: str | None, target_id: str = ""):
    """Build an ActivityPub Undo-Like object."""
    return {
        "@context": "https://www.w3.org/ns/activitystreams",
        "id": f"{BASE_URL}/likes/{uuid.uuid4()}#undo",
        "type": "Undo",
        "actor": user.actor_uri(),
        "object": {
            "id": target_id or f"{BASE_URL}/likes/{uuid.uuid4()}",
            "type": "Like",
            "actor": user.actor_uri(),
            "object": post.ap_id,
            "content": reaction or "★",
            "_misskey_reaction": reaction or "★",
        },
    }


def _fanout_to_followers(db: Session, user: User, activity: dict, action: str = "boost", threaded: bool = False):
    """Send an activity to the remote inboxes of the user's followers."""
    try:
        followers = db.query(User).join(Follow, Follow.follower_id == User.id).filter(Follow.following_id == user.id).all()
        sent_inboxes = set()
        for follower in followers:
            if follower.is_remote and (follower.shared_inbox_url or follower.inbox_url):
                inbox = follower.shared_inbox_url or follower.inbox_url
                if inbox not in sent_inboxes:
                    sent_inboxes.add(inbox)
                    try:
                        if threaded:
                            spawn(_post_to_inbox, inbox, activity, user)
                        else:
                            _post_to_inbox(inbox, activity, user)  # type: ignore[arg-type]
                    except Exception as e:
                        logger.error("Failed to fan-out %s to inbox %s: %s", action, inbox, e, exc_info=True)
    except Exception as e:
        logger.error("Failed to query followers for %s fan-out: %s", action, e, exc_info=True)


def _broadcast_update_actor(user):
    """Deliver Update actor activity to remote followers (background thread)."""
    try:
        update = {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": f"{user.actor_uri()}#updates/{uuid.uuid4()}",
            "type": "Update",
            "actor": user.actor_uri(),
            "object": to_ap_actor(user),
        }
        broadcast_to_followers(user, update)
    except Exception as e:
        logger.error("Failed to broadcast Update actor: %s", e, exc_info=True)


def _broadcast_delete_actor(user):
    """Deliver Delete actor activity to remote followers so they purge cached content."""
    try:
        actor_uri = user.actor_uri()
        delete = {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": f"{actor_uri}#delete",
            "type": "Delete",
            "actor": actor_uri,
            "to": ["https://www.w3.org/ns/activitystreams#Public"],
            "object": actor_uri,
        }
        broadcast_to_followers(user, delete)
    except Exception as e:
        logger.error("Failed to broadcast Delete actor: %s", e, exc_info=True)
