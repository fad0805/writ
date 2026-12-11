"""Inbound ActivityPub handling for WRIT series and episodes."""

import contextlib
import datetime
import json
import logging
import re
import time
import uuid
from urllib.parse import urlparse

from app.config.settings import SECRET_KEY
from app.core.activitypub._fetch import _ap_fetch, _resolve_actor
from app.core.activitypub._media import _cache_remote_media
from app.core.activitypub._outbound import _send_series_accept
from app.core.activitypub._utils import _get_instance_actor
from app.core.push import send_push_to_user
from app.core.threads import spawn
from app.core.timeline_stream import broadcast_notif_sound, broadcast_refresh_notifs
from app.db.database import get_session
from app.models import Episode, Novel, Notification, SeriesFollow, User
from app.utils.content_parser import _sanitize_html
from app.utils.crypto import get_private_key
from app.utils.to_ap_series import ensure_series_keypair, series_ap_id, series_key_id

logger = logging.getLogger("writ.activitypub.series")

_PUBLIC_URIS = {
    "https://www.w3.org/ns/activitystreams#Public",
    "as:Public",
}
_SERIES_SYNC_TTL = 600
_series_sync_cache: dict[int, float] = {}


def _types(obj: dict) -> set[str]:
    raw = obj.get("type", "")
    if isinstance(raw, str):
        return {raw}
    if isinstance(raw, list):
        return {str(item) for item in raw}
    return set()


def is_series_object(obj: dict) -> bool:
    return bool(_types(obj) & {"Series", "writ:Series"})


def is_episode_object(obj: dict) -> bool:
    return bool(_types(obj) & {"Episode", "writ:Episode"})


def _first_id(value) -> str:
    if isinstance(value, list):
        value = value[0] if value else ""
    if isinstance(value, dict):
        value = value.get("id", "")
    return value if isinstance(value, str) else ""


def _collection_page(data: dict) -> tuple[list | None, str]:
    """OrderedCollection(Page)에서 항목과 다음 URL을 꺼낸다.

    최상위 OrderedCollection은 ``orderedItems`` 대신 ``first`` 페이지만
    가리키므로, 항목이 없으면 호출자가 first로 이동해야 한다.
    반환값의 items가 None이면 first 링크로 이동해야 한다는 뜻이다.
    """
    items = data.get("orderedItems")
    if items is None:
        return None, _first_id(data.get("first"))
    if not isinstance(items, list):
        return None, ""
    return items, _first_id(data.get("next"))


def find_local_series_by_ap_id(session, object_url: str) -> Novel | None:
    """로컬 시리즈를 AP ID 또는 /series/{uuid} URL로 찾는다."""
    if not object_url:
        return None
    series = session.query(Novel).filter_by(
        ap_id=object_url,
        is_remote=False,
        is_deleted=False,
    ).first()
    if series:
        return series
    path = urlparse(object_url).path.rstrip("/")
    match = re.fullmatch(r"/series/([^/]+)", path)
    if not match:
        return None
    return session.query(Novel).filter_by(
        uuid=match.group(1),
        is_remote=False,
        is_deleted=False,
    ).first()


def _date(value: str):
    if not value:
        return None
    with contextlib.suppress(ValueError, TypeError):
        return datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    return None


def _visibility(obj: dict) -> str:
    raw = obj.get("writ:seriesVisibility") or obj.get("seriesVisibility")
    if raw in ("public", "unlisted", "private"):
        return raw
    to = obj.get("to", [])
    cc = obj.get("cc", [])
    if isinstance(to, str):
        to = [to]
    if isinstance(cc, str):
        cc = [cc]
    to_set, cc_set = set(to), set(cc)
    if _PUBLIC_URIS & to_set:
        return "public"
    if _PUBLIC_URIS & cc_set:
        return "unlisted"
    return "unlisted"


def _tag_names(obj: dict) -> str:
    names = []
    for tag in (obj.get("tag") or []):
        if isinstance(tag, dict) and tag.get("type") == "Hashtag":
            name = (tag.get("name") or "").lstrip("#").strip()
            if name:
                names.append(name)
    return " ".join(names)


def _icon_url(obj: dict) -> str:
    icon = obj.get("icon")
    if isinstance(icon, list):
        icon = icon[0] if icon else {}
    if isinstance(icon, dict):
        url = icon.get("url") or icon.get("href") or ""
        if isinstance(url, list):
            url = url[0] if url else ""
        if isinstance(url, dict):
            url = url.get("href") or url.get("url") or ""
        return str(url)
    return ""


def _ensure_remote_author(owner_url: str, signer: User | None) -> User | None:
    if not owner_url:
        return None
    with get_session() as session:
        existing = session.query(User).filter_by(remote_url=owner_url, is_remote=True).first()
        if existing:
            return existing
    return _resolve_actor(owner_url, sign_as=signer)


def _store_remote_series(obj: dict, actor_url: str) -> Novel | None:
    series_id = _first_id(obj.get("id"))
    owner_url = _first_id(obj.get("attributedTo")) or obj.get("writ:owner") or ""
    if not series_id or not owner_url:
        return None
    if actor_url and actor_url not in (series_id, owner_url):
        logger.warning("[SERIES] actor mismatch: actor=%s id=%s owner=%s", actor_url, series_id, owner_url)
        return None
    obj_domain = urlparse(series_id).hostname or ""
    owner_domain = urlparse(owner_url).hostname or ""
    if not obj_domain or (owner_domain and obj_domain != owner_domain):
        logger.warning("[SERIES] domain mismatch: id=%s owner=%s", series_id, owner_url)
        return None

    with get_session() as session:
        signer = _get_instance_actor(session)
    author = _ensure_remote_author(owner_url, signer)
    if not author:
        return None
    author_id = author.id

    visibility = _visibility(obj)
    if visibility == "private":
        return None
    cover_url = _icon_url(obj)
    if cover_url:
        cover_url = _cache_remote_media(cover_url)
    title = (obj.get("name") or "").strip() or "시리즈"
    summary = obj.get("summary") or ""
    tags = _tag_names(obj)
    status = obj.get("writ:seriesStatus") or "ongoing"
    remote_url = obj.get("url") or series_id
    published = _date(obj.get("published") or "")
    updated = _date(obj.get("updated") or "")

    with get_session() as session:
        novel = session.query(Novel).filter_by(ap_id=series_id).first()
        if not novel:
            novel = Novel(
                uuid=uuid.uuid4().hex,
                author_id=author_id,
                title=title,
                number="",
                ap_id=series_id,
                remote_url=remote_url,
                is_remote=True,
                is_published=True,
            )
            session.add(novel)
        elif novel.author_id != author_id:
            logger.warning("[SERIES] ownership change rejected: ap_id=%s", series_id)
            return None
        novel.author_id = author_id
        novel.title = title
        novel.description = summary
        novel.cover_image = cover_url
        novel.tags = tags
        novel.status = status if status in ("ongoing", "hiatus", "discontinued", "completed") else "ongoing"
        novel.visibility = visibility
        novel.is_published = True
        novel.is_sensitive = bool(obj.get("sensitive"))
        novel.is_deleted = False
        novel.fetched_at = datetime.datetime.now(datetime.UTC)
        if published:
            novel.created_at = published
        if updated:
            novel.updated_at = updated
        session.commit()
        session.refresh(novel)
        return novel


def _store_remote_episode(obj: dict, series_id: int, notify: bool = True) -> Episode | None:
    episode_id = _first_id(obj.get("id"))
    if not episode_id:
        return None
    try:
        number = int(obj.get("writ:episodeNumber") or 0)
    except (TypeError, ValueError):
        number = 0
    content = _sanitize_html(obj.get("content") or "")
    if len(content) > 2_000_000:
        content = content[:2_000_000]
    summary = obj.get("summary") or ""
    title = (obj.get("name") or "").strip() or f"{number}화"
    remote_url = obj.get("url") or episode_id
    published = _date(obj.get("published") or "")
    updated = _date(obj.get("updated") or "")

    image_urls = obj.get("writ:imageUrls") or []
    if not isinstance(image_urls, list):
        image_urls = []
    image_urls = [_cache_remote_media(str(url)) for url in image_urls if url]
    audio_url = obj.get("writ:audioUrl") or ""
    if audio_url:
        audio_url = _cache_remote_media(str(audio_url))

    with get_session() as session:
        series = session.query(Novel).filter_by(id=series_id, is_remote=True).first()
        if not series:
            return None
        linked_series = _first_id(obj.get("writ:series")) or _first_id(obj.get("isPartOf")) or ""
        if linked_series and series.ap_id and linked_series != series.ap_id:
            logger.warning("[EPISODE] series mismatch: %s != %s", linked_series, series.ap_id)
            return None
        owner_url = _first_id(obj.get("attributedTo")) or ""
        if owner_url and series.author and owner_url not in (series.author.actor_uri(), series.author.remote_url):
            logger.warning("[EPISODE] owner mismatch: obj=%s series_author=%s", owner_url, series.author.remote_url)
            return None
        episode = session.query(Episode).filter_by(ap_id=episode_id).first()
        created = episode is None
        if not episode:
            episode = Episode(
                uuid=uuid.uuid4().hex,
                novel_id=series.id,
                episode_number=number,
                title=title,
                content=content,
                ap_id=episode_id,
                remote_url=remote_url,
                is_remote=True,
                is_published=True,
            )
            session.add(episode)
        elif episode.novel_id != series.id:
            logger.warning("[EPISODE] series change rejected: ap_id=%s", episode_id)
            return None
        episode.novel_id = series.id
        episode.episode_number = number
        episode.title = title
        episode.content = content
        episode.summary = summary
        episode.comment = obj.get("writ:comment") or ""
        episode.view_mode = obj.get("writ:viewMode") or "text"
        episode.comic_view_mode = obj.get("writ:comicViewMode") or "paged"
        episode.reading_direction = obj.get("writ:readingDirection") or "ltr"
        episode.page_mode = bool(obj.get("writ:pageMode"))
        episode.image_urls = image_urls
        episode.audio_url = audio_url
        episode.is_published = True
        episode.is_deleted = False
        episode.fetched_at = datetime.datetime.now(datetime.UTC)
        if published:
            episode.created_at = published
        if updated:
            episode.updated_at = updated
        session.commit()

        notify_user_ids: list[int] = []
        if created and notify:
            followers = session.query(SeriesFollow).join(
                User, User.id == SeriesFollow.user_id
            ).filter(
                SeriesFollow.novel_id == series.id,
                User.is_remote == False,
            ).all()
            for follow in followers:
                session.add(Notification(
                    user_id=follow.user_id,
                    from_user_id=series.author_id,
                    notification_type="new_episode",
                    metadata_json=json.dumps({
                        "novel_id": series.id,
                        "novel_title": series.title,
                        "episode_id": episode.id,
                        "episode_number": episode.episode_number,
                        "episode_title": episode.title,
                    }, ensure_ascii=False),
                ))
                notify_user_ids.append(follow.user_id)
            if followers:
                session.commit()
        session.refresh(episode)

    for user_id in notify_user_ids:
        send_push_to_user(user_id, "new_episode", series.author.username, metadata={"novel_id": series.id})
        broadcast_notif_sound(user_id)
    if notify_user_ids:
        broadcast_refresh_notifs()
    return episode


def _handle_series_create_object(obj: dict, actor_url: str) -> tuple[int, str]:
    novel = _store_remote_series(obj, actor_url)
    if not novel:
        return (400, "Invalid series")
    return (200, "Series created")


def _handle_episode_create_object(obj: dict, actor_url: str) -> tuple[int, str]:
    series_id = _first_id(obj.get("writ:series")) or _first_id(obj.get("isPartOf")) or actor_url
    if not series_id:
        return (400, "Missing series")
    with get_session() as session:
        series = session.query(Novel).filter_by(ap_id=series_id).first()
    if not series:
        with get_session() as session:
            signer = _get_instance_actor(session)
        data = _ap_fetch(series_id, signer)
        if not data:
            return (404, "Series not found")
        series_obj = data.get("object", data)
        if not isinstance(series_obj, dict) or not is_series_object(series_obj):
            return (400, "Not a series")
        series = _store_remote_series(series_obj, _first_id(series_obj.get("id")))
        if not series:
            return (400, "Invalid series")
    episode = _store_remote_episode(obj, series.id)
    if not episode:
        return (400, "Invalid episode")
    return (200, "Episode created")


def handle_series_create(activity: dict) -> tuple[int, str]:
    obj = activity.get("object", {})
    if not isinstance(obj, dict):
        return (400, "Invalid object")
    actor_url = _first_id(activity.get("actor"))
    if is_series_object(obj):
        return _handle_series_create_object(obj, actor_url)
    if is_episode_object(obj):
        return _handle_episode_create_object(obj, actor_url)
    return (400, "Not a series object")


def handle_series_follow(activity: dict, series_id: int) -> tuple[int, str]:
    """원격 사용자가 로컬 시리즈 액터를 팔로우한 경우."""
    actor_url = _first_id(activity.get("actor"))
    activity_id = activity.get("id", "")
    if not actor_url:
        return (400, "Missing actor")
    with get_session() as session:
        series = session.query(Novel).filter_by(
            id=series_id,
            is_remote=False,
            is_deleted=False,
        ).first()
        if not series or series.visibility == "private":
            return (404, "Series not found")
        author = series.author
        ensure_series_keypair(series, session)
        session.commit()
        session.refresh(series)
        private_key = get_private_key(series, SECRET_KEY)

    follower = _resolve_actor(actor_url, sign_as=author)
    if not follower:
        return (404, "Follower not found")
    follower_inbox = follower.shared_inbox_url or follower.inbox_url
    follower_id = follower.id
    if not follower_inbox:
        return (400, "Follower has no inbox")

    with get_session() as session:
        follower_user = session.query(User).get(follower_id)
        if follower_user and not follower_user.supports_series:
            follower_user.supports_series = True
        existing = session.query(SeriesFollow).filter_by(
            user_id=follower_id,
            novel_id=series_id,
        ).first()
        if not existing:
            session.add(SeriesFollow(
                user_id=follower_id,
                novel_id=series_id,
                accepted=True,
                ap_activity_id=activity_id,
            ))
            session.commit()
        elif not existing.accepted:
            existing.accepted = True
            existing.ap_activity_id = activity_id
            session.commit()
        else:
            session.commit()

    with get_session() as session:
        series = session.query(Novel).get(series_id)
    if series:
        _send_series_accept(
            series,
            activity_id,
            actor_url,
            follower_inbox,
            private_key,
        )
    logger.info("[SERIES] remote follow series_id=%s follower=%s", series_id, actor_url)
    return (200, "Followed series")


def handle_series_unfollow(activity: dict) -> bool:
    obj = activity.get("object", {})
    if not isinstance(obj, dict) or obj.get("type") != "Follow":
        return False
    actor_url = _first_id(obj.get("actor")) or _first_id(activity.get("actor"))
    object_url = _first_id(obj.get("object"))
    if not actor_url or not object_url:
        return False
    with get_session() as session:
        series = find_local_series_by_ap_id(session, object_url)
        if not series:
            return False
        follower = session.query(User).filter_by(remote_url=actor_url, is_remote=True).first()
        if follower:
            session.query(SeriesFollow).filter_by(
                user_id=follower.id,
                novel_id=series.id,
            ).delete()
            session.commit()
        return True


def handle_series_update_object(obj: dict, actor_url: str) -> tuple[int, str]:
    if is_series_object(obj):
        return _handle_series_create_object(obj, actor_url)
    if is_episode_object(obj):
        return _handle_episode_create_object(obj, actor_url)
    return (400, "Not a series object")


def handle_series_delete_object(object_id: str, actor_url: str) -> tuple[int, str] | None:
    if not object_id:
        return None
    with get_session() as session:
        novel = session.query(Novel).filter_by(ap_id=object_id).first()
        if not novel:
            novel = find_local_series_by_ap_id(session, object_id)
        if novel:
            if novel.author and novel.author.remote_url and actor_url not in (novel.ap_id, novel.author.remote_url):
                return (403, "Actor does not own this series")
            novel.is_deleted = True
            session.query(Episode).filter_by(novel_id=novel.id).update({Episode.is_deleted: True})
            session.query(SeriesFollow).filter_by(novel_id=novel.id).delete()
            session.commit()
            return (200, "Series deleted")
        episode = session.query(Episode).filter_by(ap_id=object_id).first()
        if episode:
            if episode.novel and episode.novel.author and episode.novel.author.remote_url:
                if actor_url not in (episode.novel.ap_id, episode.novel.author.remote_url):
                    return (403, "Actor does not own this episode")
            episode.is_deleted = True
            session.commit()
            return (200, "Episode deleted")
    return None


def sync_remote_series(user_id: int, max_pages: int = 10, timeout: int = 10) -> int:
    """원격 WRIT 유저의 공개/전체공개 시리즈 컬렉션을 동기화한다."""
    with get_session() as session:
        user = session.query(User).filter_by(id=user_id, is_remote=True).first()
        if not user or not user.remote_url:
            return 0
        signer = _get_instance_actor(session)
        series_url = f"{user.remote_url.rstrip('/')}/series"
    fetched = 0
    pages = 0
    visited: set[str] = set()
    while series_url and pages < max_pages:
        if series_url in visited:
            break
        visited.add(series_url)
        data = _ap_fetch(series_url, signer, timeout=timeout)
        if not isinstance(data, dict):
            break
        items, next_url = _collection_page(data)
        if items is None:
            # 최상위 OrderedCollection → first 페이지로 이동 (페이지 예산 소모 없음)
            series_url = next_url
            continue
        for item in items:
            if isinstance(item, dict) and is_series_object(item):
                if _store_remote_series(item, _first_id(item.get("id"))):
                    fetched += 1
        series_url = next_url
        pages += 1
    return fetched


_series_episode_sync_cache: dict[int, float] = {}
_SERIES_EPISODE_SYNC_TTL = 300


def sync_remote_series_episodes(novel_id: int) -> int:
    """원격 시리즈의 에피소드 목록을 동기화한다. 본문은 열 때 가져온다."""
    with get_session() as session:
        novel = session.query(Novel).filter_by(
            id=novel_id,
            is_remote=True,
            is_deleted=False,
        ).first()
        if not novel or not novel.ap_id:
            return 0
        signer = _get_instance_actor(session)
        episodes_url = f"{novel.ap_id.rstrip('/')}/episodes"
    fetched = 0
    pages = 0
    visited: set[str] = set()
    while episodes_url and pages < 50:
        if episodes_url in visited:
            break
        visited.add(episodes_url)
        data = _ap_fetch(episodes_url, signer)
        if not isinstance(data, dict):
            break
        items, next_url = _collection_page(data)
        if items is None:
            # 최상위 OrderedCollection → first 페이지로 이동 (페이지 예산 소모 없음)
            episodes_url = next_url
            continue
        for item in items:
            if isinstance(item, dict) and is_episode_object(item):
                if _store_remote_episode(item, novel_id, notify=False):
                    fetched += 1
        episodes_url = next_url
        pages += 1
    return fetched


def maybe_sync_remote_series_episodes(novel_id: int) -> None:
    now = time.time()
    last = _series_episode_sync_cache.get(novel_id, 0)
    if now - last < _SERIES_EPISODE_SYNC_TTL:
        return
    _series_episode_sync_cache[novel_id] = now
    spawn(sync_remote_series_episodes, novel_id)


def fetch_remote_episode_content(episode_id: int) -> bool:
    """원격 에피소드 본문이 비어 있을 때 AP 객체를 다시 가져와 채운다."""
    with get_session() as session:
        episode = session.query(Episode).filter_by(
            id=episode_id,
            is_remote=True,
            is_deleted=False,
        ).first()
        if not episode:
            return False
        if (episode.content or "").strip():
            return True
        ap_id = episode.ap_id
        novel_id = episode.novel_id
        signer = _get_instance_actor(session)
    if not ap_id:
        return False
    data = _ap_fetch(ap_id, signer)
    if not isinstance(data, dict):
        return False
    obj = data.get("object", data)
    if not isinstance(obj, dict) or not is_episode_object(obj):
        return False
    return _store_remote_episode(obj, novel_id, notify=False) is not None


def maybe_sync_remote_series(user_id: int) -> None:
    now = time.time()
    last = _series_sync_cache.get(user_id, 0)
    if now - last < _SERIES_SYNC_TTL:
        return
    _series_sync_cache[user_id] = now
    spawn(sync_remote_series, user_id)
