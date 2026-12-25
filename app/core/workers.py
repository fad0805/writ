import base64
import contextlib
import datetime
import hashlib
import json
import logging
import time
from urllib.parse import urlparse

from sqlalchemy import or_

from app.config.settings import (
    AUTO_DELETE_INTERVAL_SECONDS,
    BASE_URL,
    ORPHAN_MEDIA_MIN_AGE_DAYS,
    SECRET_KEY,
    SUSPENDED_ACCOUNT_RETENTION_DAYS,
    UNVERIFIED_ACCOUNT_RETENTION_DAYS,
)
from app.core.activitypub import (
    _broadcast_delete_actor,
    _cleanup_remote_data,
    _deliver_sync_with_error,
    _get_instance_actor,
    _purge_gone_remote_actor,
    _resolve_actor,
    _send_delete_post,
)
from app.core.archive import cleanup_expired_archives, delete_user_archives
from app.core.auth import delete_user_sessions
from app.core.timeline_stream import broadcast_delete, broadcast_refresh_notifs
from app.db.database import engine, get_session
from app.models import (
    Bookmark,
    Boost,
    Follow,
    Like,
    MediaAsset,
    Notification,
    Novel,
    PendingDelivery,
    Post,
    PushSubscription,
    User,
    Vote,
)
from app.utils.boost_cleanup import delete_boost_pointers
from app.utils.crypto import decrypt_key, sign_string
from app.utils.log import log_admin_action
from app.utils.media_refs import (
    collect_referenced_media_keys,
    delete_media_urls_if_unreferenced,
    post_media_urls,
)
from app.utils.storage import LocalStorage, get_storage
from app.utils.user_content import purge_user_content

logger = logging.getLogger(__name__)


def _next_3am():
    now = datetime.datetime.now()
    target = now.replace(hour=3, minute=0, second=0, microsecond=0)
    if target <= now:
        target += datetime.timedelta(days=1)
    return (target - now).total_seconds()


def delivery_worker():
    while True:
        time.sleep(30)
        try:
            # 네트워크 I/O 동안 DB 쓰기 트랜잭션을 잡고 있으면 SQLite에서
            # 다른 쓰기가 락을 기다리며 블로킹된다. 배치를 먼저 수집하고
            # 세션을 닫은 뒤 배달하고, 결과를 항목별로 짧게 커밋한다.
            items = []
            with get_session() as s:
                rows = s.query(PendingDelivery).filter_by(status="pending").order_by(PendingDelivery.created_at).limit(50).all()
                for item in rows:
                    sender = s.query(User).get(item.sender_id)
                    if not sender:
                        item.status = "failed"
                        item.last_error = "Sender not found"
                        continue
                    actor_uri = item.actor_uri or sender.actor_uri()
                    private_key = sender.private_key
                    if actor_uri != sender.actor_uri() and actor_uri.startswith(f"{BASE_URL}/series/"):
                        uuid = actor_uri[len(f"{BASE_URL}/series/"):].split("/", 1)[0]
                        novel = s.query(Novel).filter_by(uuid=uuid).first()
                        if novel and novel.private_key:
                            private_key = novel.private_key
                    items.append({
                        "id": item.id,
                        "inbox_url": item.inbox_url,
                        "activity_json": item.activity_json,
                        "private_key": private_key,
                        "actor_uri": actor_uri,
                    })
                s.commit()

            for it in items:
                try:
                    activity = json.loads(it["activity_json"])
                    body = json.dumps(activity, ensure_ascii=True, sort_keys=True).encode("utf-8")
                    digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
                    date = datetime.datetime.now(datetime.UTC).strftime("%a, %d %b %Y %H:%M:%S GMT")
                    parsed = urlparse(it["inbox_url"])
                    path = parsed.path or "/"
                    signed_string = f"(request-target): post {path}\nhost: {parsed.netloc}\ndate: {date}\ndigest: SHA-256={digest}"
                    signature = sign_string(signed_string, decrypt_key(it["private_key"], SECRET_KEY))
                    signature_header = (
                        f'keyId="{it["actor_uri"]}#main-key",'
                        f'algorithm="rsa-sha256",'
                        f'headers="(request-target) host date digest",'
                        f'signature="{signature}"'
                    )
                    headers = {
                        "Content-Type": "application/activity+json",
                        "Signature": signature_header,
                        "Date": date,
                        "Digest": f"SHA-256={digest}",
                        "Host": parsed.netloc,
                    }
                    ok, deliver_error = _deliver_sync_with_error(it["inbox_url"], body, headers)
                    with get_session() as s2:
                        if ok:
                            s2.query(PendingDelivery).filter_by(id=it["id"]).delete()
                        else:
                            row = s2.query(PendingDelivery).get(it["id"])
                            if row:
                                row.attempts += 1
                                # 실제 실패 원인을 남긴다(과거에는 재시도 한도 메시지로 덮어써 원인 추적이 불가능했다).
                                row.last_error = (deliver_error or "unknown error")[:500]
                                if row.attempts >= 7:
                                    row.status = "failed"
                        s2.commit()
                except Exception as e:
                    with get_session() as s2:
                        row = s2.query(PendingDelivery).get(it["id"])
                        if row:
                            row.attempts += 1
                            row.last_error = str(e)
                            if row.attempts >= 7:
                                row.status = "failed"
                        s2.commit()
        except Exception as e:
            logger.error("Delivery worker error: %s", e, exc_info=True)


_CPU_PROBE_INTERVAL = 10.0
_cpu_cache: tuple[float, float] | None = None


def _get_cpu_percent() -> float:
    """CPU 사용률(%). /proc/stat 두 읽기 사이에 1초를 자야 해서 결과를 캐시한다.

    측정 자체가 1초짜리 대기로부다. 자동삭제는 글 한 건마다 `_server_busy()`를
    부르므로 캐시 없이 두면 삭제 속도가 순수 sleep 때문에 1건/초로 묶인다.
    (회귀: 프로덕션(Linux)에서만 /proc/stat이 있어 1초 대기가 발현됐다)
    """
    global _cpu_cache
    now = time.time()
    if _cpu_cache is not None and _cpu_cache[0] > now:
        return _cpu_cache[1]
    try:
        with open("/proc/stat") as f:
            parts = f.readline().split()
        idle1 = int(parts[4])
        total1 = sum(int(x) for x in parts[1:])
        time.sleep(1)
        with open("/proc/stat") as f:
            parts = f.readline().split()
        idle2 = int(parts[4])
        total2 = sum(int(x) for x in parts[1:])
        total_d = total2 - total1
        idle_d = idle2 - idle1
        value = (1 - idle_d / total_d) * 100 if total_d else 0.0
    except Exception:
        value = 0.0
    _cpu_cache = (time.time() + _CPU_PROBE_INTERVAL, value)
    return value


def _server_busy():
    if _get_cpu_percent() > 70:
        return True
    try:
        pool = engine.pool
        checkedout = pool.checkedout()
        size = pool.size()
        if size > 0 and checkedout / size > 0.8:
            return True
    except Exception:
        pass
    return False


def refresh_remote_profiles():
    """Refresh profiles and remove remote accounts that return HTTP 410 Gone.

    Refreshes a small batch of the least-recently-refreshed remote users, but
    only when the server is idle. Each user is re-attempted at most once every
    ~24 hours, so remote profile changes get picked up over time without load.

    When a refresh fails, the actor URL is probed once more. Only a definite
    ``410 Gone`` deletes the local copy (the account and its posts); timeouts,
    401/403, 404, and 5xx responses are treated as transient and leave data
    intact.
    """
    REFRESH_STALE_SECONDS = 24 * 3600  # 24시간마다 갱신 시도
    CHECK_INTERVAL_SECONDS = 3600
    BATCH_SIZE = 50

    time.sleep(300)  # give the server time to boot
    while True:
        try:
            if _server_busy():
                logger.info("refresh_remote_profiles: server busy, skipping")
                time.sleep(1800)
                continue

            cutoff = datetime.datetime.now(datetime.UTC) - datetime.timedelta(seconds=REFRESH_STALE_SECONDS)
            with get_session() as s:
                signer = _get_instance_actor(s)
                candidates = [
                    (u.id, u.username, u.remote_url)
                    for u in s.query(User).filter(
                        User.is_remote == True,
                        or_(User.updated_at == None, User.updated_at < cutoff),
                    ).order_by(User.updated_at.asc().nullsfirst()).limit(BATCH_SIZE).all()
                    if u.remote_url
                ]

            for uid, uname, remote_url in candidates:
                if _server_busy():
                    logger.info("refresh_remote_profiles: busy mid-batch, stopping")
                    break
                try:
                    refreshed = _resolve_actor(remote_url, force_refresh=True, sign_as=signer)
                    logger.info("refresh_remote_profiles: refreshed %s -> %s", uname, "ok" if refreshed else "failed")
                    # Only when the normal resolve fails do we pay for a second
                    # request to distinguish "gone" from a transient failure.
                    if not refreshed and _purge_gone_remote_actor(uid, remote_url, sign_as=signer):
                        logger.info("refresh_remote_profiles: purged gone actor %s (%s)", uname, remote_url)
                        log_admin_action(
                            None,
                            "system",
                            "remote_actor_auto_purge",
                            target_type="user",
                            target_id=uid,
                            target_username=uname,
                            details=f"410 Gone: {remote_url}",
                        )
                        continue
                except Exception as e:
                    logger.warning("refresh_remote_profiles: failed %s: %s", uname, e)
                # Mark as attempted so unreachable servers aren't retried too often
                try:
                    with get_session() as s2:
                        u = s2.query(User).get(uid)
                        if u:
                            u.updated_at = datetime.datetime.now(datetime.UTC)
                            s2.commit()
                except Exception:
                    pass
                time.sleep(5)
        except Exception as e:
            logger.error("refresh_remote_profiles error: %s", e, exc_info=True)
        time.sleep(CHECK_INTERVAL_SECONDS)


def _run_auto_delete_once() -> int:
    """Auto-delete의 실제 실행 단위: 만료된 글을 찾아 하드 삭제하고 삭제 수를 반환한다.

    Checks CPU/DB load before and during execution; aborts if too busy.
    Uses user.post_lifetime (days) + post.created_at to determine expiry.
    삭제는 COMMIT_BATCH 건마다 커밋해, 대상이 많아도 쓰기 트랜잭션이 한 번에
    다 묶이지 않게 하고 중간에 죽어도 진행 상황이 남게 한다."""
    COMMIT_BATCH = 200
    deleted = 0
    since_commit = 0
    _autodel_notif_users = set()
    with get_session() as s:
        now = datetime.datetime.now(datetime.UTC)
        users_with_lifetime = s.query(User).filter(
            User.post_lifetime > 0,
            User.is_remote == False,
        ).all()
        for u in users_with_lifetime:
            exc = u.post_lifetime_exceptions or []
            # 핀은 User.pinned_posts(프로필 렌더용)와 Post.is_pinned(마스토돈 API
            # 노출용) 두 곳에 있고, 웹 UI 핀 버그 때문에 예전 데이터는 한쪽만
            # 채워져 있을 수 있다. 예외 판정은 두 신호를 모두 본다.
            pinned_ids = {int(pid) for pid in (u.pinned_posts or []) if str(pid).isdigit()}
            cutoff = now - datetime.timedelta(days=u.post_lifetime)
            expired = s.query(Post).filter(
                Post.author_id == u.id,
                Post.is_deleted == False,
                Post.created_at <= cutoff,
            ).all()
            for post in expired:
                if _server_busy():
                    logger.info("Auto-delete: server busy mid-run, stopping at %d", deleted)
                    break
                try:
                    if "pinned" in exc and (post.is_pinned or post.id in pinned_ids):
                        continue
                    if "dm" in exc and post.is_dm:
                        continue
                    if "liked" in exc and s.query(Like).filter_by(user_id=u.id, post_id=post.id).first():
                        continue
                    if "bookmarked" in exc and s.query(Bookmark).filter_by(user_id=u.id, post_id=post.id).first():
                        continue
                    if "poll" in exc and post.poll_data:
                        continue
                    if "media" in exc and post.media_attachments:
                        continue
                    media_urls = post_media_urls(post, s)
                    for _n in s.query(Notification.user_id).filter(Notification.post_id == post.id).distinct().all():
                        _autodel_notif_users.add(_n[0])
                    s.query(Notification).filter(Notification.post_id == post.id).delete()
                    s.query(Like).filter(Like.post_id == post.id).delete()
                    s.query(Boost).filter(Boost.post_id == post.id).delete()
                    s.query(Bookmark).filter(Bookmark.post_id == post.id).delete()
                    s.query(Vote).filter(Vote.post_id == post.id).delete()
                    delete_boost_pointers(s, post.id)

                    ap_id = post.ap_id or ""
                    if ap_id and ap_id.startswith("http"):
                        with contextlib.suppress(Exception):
                            _send_delete_post(post, u)

                    s.delete(post)
                    s.flush()

                    if media_urls:
                        try:
                            delete_media_urls_if_unreferenced(s, media_urls)
                        except Exception:
                            logger.warning("Auto-delete media cleanup failed for post %s", post.id, exc_info=True)

                    with contextlib.suppress(Exception):
                        broadcast_delete(post.id)
                    deleted += 1
                    since_commit += 1
                    if since_commit >= COMMIT_BATCH:
                        s.commit()
                        since_commit = 0
                except Exception:
                    # 개별 글 실패가 전체 워커를 죽이지는 않되, 원인은 반드시 남긴다.
                    logger.error("Auto-delete failed for post %s", post.id, exc_info=True)
            if _server_busy():
                break
        if deleted:
            s.commit()
            logger.info("Auto-deleted %d expired posts", deleted)
            try:
                for _uid in _autodel_notif_users:
                    broadcast_refresh_notifs(_uid)
            except Exception:
                pass
    return deleted


def auto_delete_expired_posts():
    """Hard-delete expired posts every AUTO_DELETE_INTERVAL_SECONDS.

    예전엔 하루 한 번(3시)만 돌았다. 서버가 그때 바쁘면 패스가 0건으로 끊기고
    남은 글은 다음 날까지 갇혔다. 주기적으로 돌리면 부하로 미루더라도 다음 주기에
    이어서 처리된다.

    한 주기 안에서는 0건이 나올 때까지 반복해 백로그를 비운다. 영구 실패하는 글
    하나가 있어도 0이 안 나오므로 MAX_PASSES로 상한을 둔다. 패스 간 대기
    (PASS_COOLDOWN)로 DB에 연속 부하를 주지 않는다.
    """
    MAX_PASSES = 24
    PASS_COOLDOWN = 30

    time.sleep(min(AUTO_DELETE_INTERVAL_SECONDS, 300))
    while True:
        try:
            if _server_busy():
                logger.info("Auto-delete: server busy, skipping this cycle")
            else:
                total = 0
                for attempt in range(MAX_PASSES):
                    deleted = _run_auto_delete_once()
                    if not deleted:
                        break
                    total += deleted
                    if attempt + 1 < MAX_PASSES:
                        time.sleep(PASS_COOLDOWN)
                if total:
                    logger.info("Auto-delete cycle finished, deleted %d posts", total)
        except Exception as e:
            logger.error("Auto-delete worker error: %s", e, exc_info=True)
        time.sleep(AUTO_DELETE_INTERVAL_SECONDS)


def _as_utc(value):
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=datetime.UTC)
    return value.astimezone(datetime.UTC)


def _anonymize_stale_account(s, user: User) -> None:
    """미인증/정지 기간이 지난 계정의 콘텐츠와 프로필을 탈퇴 계정처럼 정리한다."""
    purge_user_content(s, user.id)
    s.query(Notification).filter(
        or_(Notification.user_id == user.id, Notification.from_user_id == user.id)
    ).delete(synchronize_session=False)
    s.query(Follow).filter(
        or_(Follow.follower_id == user.id, Follow.following_id == user.id)
    ).delete(synchronize_session=False)
    s.query(PushSubscription).filter_by(user_id=user.id).delete(synchronize_session=False)

    user.display_name = "탈퇴한 회원"
    user.summary = ""
    user.email = f"deleted_{user.id}@deleted.local"
    user.email_verified = False
    user.profile_image = ""
    user.header_image = ""
    user.password_hash = "deleted"
    user.is_deactivated = True
    user.is_suspended = False
    user.is_frozen = False
    user.is_limited = False
    user.is_deceased = False
    user.suspended_at = None
    user.is_locked = False
    user.is_bot = False
    user.custom_fields = []
    user.profile_hashtags = []
    user.session_token = ""
    user.aliases = []
    user.moved_to = ""
    user.recent_ips = []
    user.verification_token = ""
    user.reset_token = ""


def _run_account_cleanup_once(now_dt: datetime.datetime | None = None) -> int:
    """미인증 또는 정지 상태로 보존 기간이 지난 로컬 계정을 자동 삭제한다.

    삭제는 계정 행을 즉시 지우는 대신 기존 탈퇴 계정과 동일하게 콘텐츠를
    정리하고 프로필을 익명화(is_deactivated=True)한다. FK로 연결된 기록이
    남아 있어도 안전하고, 원격 서버에는 액터 Delete를 다시 전파한다.
    """
    now_dt = _as_utc(now_dt or datetime.datetime.now(datetime.UTC))
    unverified_cutoff = now_dt - datetime.timedelta(days=UNVERIFIED_ACCOUNT_RETENTION_DAYS)
    suspended_cutoff = now_dt - datetime.timedelta(days=SUSPENDED_ACCOUNT_RETENTION_DAYS)
    deleted: list[tuple[int, str, str]] = []

    with get_session() as s:
        candidates = s.query(User).filter(User.is_remote == False).all()
        for user in candidates:
            if getattr(user, "is_deactivated", False):
                continue
            # 관리자/조율자 및 커스텀 역할 계정은 자동 삭제 대상에서 제외한다.
            if (user.role or "user") != "user":
                continue

            reason = None
            if getattr(user, "is_suspended", False):
                suspended_at = _as_utc(
                    user.suspended_at or user.updated_at or user.created_at
                )
                if suspended_at is not None and suspended_at <= suspended_cutoff:
                    reason = "suspended"
            elif not user.email_verified:
                created_at = _as_utc(user.created_at)
                if created_at is not None and created_at <= unverified_cutoff:
                    reason = "unverified"
            if not reason:
                continue

            user_id = user.id
            username = user.username
            try:
                _broadcast_delete_actor(user)
                _anonymize_stale_account(s, user)
                s.commit()
                deleted.append((user_id, username, reason))
            except Exception:
                s.rollback()
                logger.error(
                    "Account cleanup failed for user %s", user_id, exc_info=True
                )

    for user_id, username, reason in deleted:
        try:
            delete_user_sessions(user_id)
            delete_user_archives(user_id)
        except Exception:
            logger.warning("Account cleanup post-step failed for %s", user_id, exc_info=True)
        log_admin_action(
            None,
            "system",
            "account_auto_delete",
            target_type="user",
            target_id=user_id,
            target_username=username,
            details=reason,
        )
    return len(deleted)


def periodic_account_cleanup():
    """미인증/정지 계정 보존 기간 만료분을 주기적으로 정리한다."""
    time.sleep(min(AUTO_DELETE_INTERVAL_SECONDS, 300))
    while True:
        try:
            deleted = _run_account_cleanup_once()
            if deleted:
                logger.info("Auto-deleted %d stale local accounts", deleted)
        except Exception as e:
            logger.error("Account cleanup worker error: %s", e, exc_info=True)
        time.sleep(AUTO_DELETE_INTERVAL_SECONDS)


def _cleanup_orphan_media_once(storage, now: float | None = None) -> int:
    """로컬 저장소의 미참조 미디어/레거시 에피소드 오디오를 한 번 정리한다."""
    with get_session() as s:
        used = collect_referenced_media_keys(s, storage)

    now = time.time() if now is None else now
    deleted = 0
    deleted_keys: list[str] = []
    # 미디어 업로드(media/)와 레거시 에피소드 오디오(episodes/audio/)를 함께 정리한다.
    for prefix in ("media", "episodes/audio"):
        for key in storage.list_keys(prefix):
            if key.startswith("media/remote/"):
                continue
            if key in used:
                continue
            mtime = storage.mtime(key)
            if mtime is not None and now - mtime > ORPHAN_MEDIA_MIN_AGE_DAYS * 24 * 3600:
                try:
                    storage.delete(key)
                    deleted_keys.append(key)
                    deleted += 1
                except Exception:
                    pass
    # 파일과 함께 dedupe 인덱스 행도 제거하고, 파일이 이미 없는 stale 행도 청소한다.
    with get_session() as s:
        if deleted_keys:
            s.query(MediaAsset).filter(MediaAsset.storage_key.in_(deleted_keys)).delete(
                synchronize_session=False
            )
        for (asset_id, key) in s.query(MediaAsset.id, MediaAsset.storage_key).all():
            try:
                if not storage.exists(key):
                    s.query(MediaAsset).filter_by(id=asset_id).delete(synchronize_session=False)
            except Exception:
                continue
        s.commit()
    return deleted


def cleanup_orphan_media():
    """Reclaim local media files (uploads/media/) no longer referenced anywhere.

    '지우고 다시 쓰기'로 보존됐지만(keep_media=true) 새 글에 재첨부되지 않거나, 작성 중
    업로드만 하고 게시하지 않은 미디어가 고아로 남는다. 매일 3시에 저장소를 스캔해
    (1) Post.media_attachments, HTML content(게시글/에피소드/공지/초안),
        Episode.image_urls, 또는 RemoteMedia.local_url에 존재하지 않고
    (2) 생성(수정)된 지 임계 시간 이상 지난 파일을 삭제한다.

    원격 캐시 미디어(media/remote/)는 _cleanup_expired_media가 별도 관리하므로 제외하고,
    아바타/헤더/이모지/커버는 서로 다른 경로라 이 작업과 무관하다.
    임계 일수는 ORPHAN_MEDIA_MIN_AGE_DAYS로 조정할 수 있다."""
    time.sleep(min(_next_3am(), 300))
    while True:
        try:
            if _server_busy():
                logger.info("Media cleanup: server busy, skipping")
                time.sleep(1800)
                continue

            # 계정 아카이브는 저장소 종류와 무관하게 보관 기간이 지나면 삭제한다.
            try:
                cleanup_expired_archives()
            except Exception:
                logger.warning("Archive cleanup failed", exc_info=True)

            storage = get_storage()
            if not isinstance(storage, LocalStorage):
                time.sleep(3600)
                continue

            deleted = _cleanup_orphan_media_once(storage)
            if deleted:
                logger.info("Cleaned %d orphaned media files", deleted)
        except Exception as e:
            logger.error("Media cleanup worker error: %s", e, exc_info=True)
        time.sleep(_next_3am() + 60)


_REMOTE_DATA_CLEANUP_INTERVAL_SECONDS = 3600


def periodic_remote_data_cleanup():
    """오래된 중복 활동 기록/원격 데이터를 주기적으로 정리한다.

    시작 시점 정리는 lifespan에서 이미 하므로, 여기서는 한 번 기다린 뒤
    주기적으로 실행해 장시간 실행 중에도 테이블이 계속 자라지 않게 한다.
    """
    while True:
        time.sleep(_REMOTE_DATA_CLEANUP_INTERVAL_SECONDS)
        try:
            _cleanup_remote_data()
        except Exception as e:
            logger.error("Remote data cleanup worker error: %s", e, exc_info=True)
