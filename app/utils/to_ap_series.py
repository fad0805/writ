"""ActivityPub serializers for WRIT series and episodes.

시리즈는 WRIT 인스턴스끼리만 해석하는 확장 액터(Group + writ:Series)로 노출한다.
Mastodon/Misskey 같은 Note 기반 서버에는 기존 홍보 Note만 전달하고,
이 객체들은 WRIT 인스턴스에서만 사용한다.
"""

import re
from typing import Any

from app.config.settings import BASE_URL, SECRET_KEY
from app.utils.ap_context import WRIT_CONTEXT
from app.utils.crypto import encrypt_key, generate_keypair
from app.utils.to_ap_serializer import _ap_datetime

AS_CONTEXT = "https://www.w3.org/ns/activitystreams"


def _context() -> list[Any]:
    return [AS_CONTEXT, WRIT_CONTEXT]


def _absolute_url(url: str) -> str:
    if not url:
        return ""
    if url.startswith("/"):
        return f"{BASE_URL}{url}"
    return url


def _absolute_internal_links(content: str) -> str:
    if not content:
        return ""
    content = re.sub(
        r'href="(/(?:series|episode)/[^"]*)"',
        lambda m: f'href="{BASE_URL}{m.group(1)}"',
        content,
    )
    content = re.sub(
        r'href="(/@\w+)"',
        lambda m: f'href="{BASE_URL}{m.group(1)}"',
        content,
    )
    return content


def series_ap_id(novel) -> str:
    if getattr(novel, "ap_id", ""):
        return novel.ap_id
    return f"{BASE_URL}/series/{novel.uuid}"


def episode_ap_id(episode) -> str:
    if getattr(episode, "ap_id", ""):
        return episode.ap_id
    novel = episode.novel
    return f"{BASE_URL}/series/{novel.uuid}/episodes/{episode.uuid}"


def series_key_id(novel) -> str:
    return f"{series_ap_id(novel)}#main-key"


def series_inbox_uri(novel) -> str:
    return f"{series_ap_id(novel)}/inbox"


def series_outbox_uri(novel) -> str:
    return f"{series_ap_id(novel)}/outbox"


def series_followers_uri(novel) -> str:
    return f"{series_ap_id(novel)}/followers"


def series_episodes_uri(novel) -> str:
    return f"{series_ap_id(novel)}/episodes"


def ensure_series_keypair(novel, session) -> None:
    """시리즈 액터 키가 없으면 생성한다."""
    if getattr(novel, "is_remote", False):
        return
    if not getattr(novel, "ap_id", ""):
        novel.ap_id = f"{BASE_URL}/series/{novel.uuid}"
    if getattr(novel, "private_key", None) and getattr(novel, "public_key", None):
        return
    private_key, public_key = generate_keypair()
    novel.private_key = encrypt_key(private_key, SECRET_KEY)
    novel.public_key = public_key
    session.add(novel)


def _series_tags(novel) -> list[dict]:
    tags = []
    for raw in (novel.tags or "").replace(",", " ").split():
        name = raw.strip().lstrip("#")
        if name:
            tags.append(
                {
                    "type": "Hashtag",
                    "name": f"#{name}",
                    "href": f"{BASE_URL}/tags/{name}",
                }
            )
    return tags


def to_ap_series(novel, episode_count: int | None = None) -> dict:
    series_id = series_ap_id(novel)
    if episode_count is None:
        episodes = getattr(novel, "episodes", None)
        episode_count = len(episodes) if episodes is not None else 0
    obj: dict[str, Any] = {
        "@context": _context(),
        "id": series_id,
        "type": ["Group", "Series"],
        "name": novel.title,
        "summary": novel.description or "",
        "url": f"{BASE_URL}/series/{novel.id}",
        "attributedTo": novel.author.actor_uri(),
        "inbox": series_inbox_uri(novel),
        "outbox": series_outbox_uri(novel),
        "followers": series_followers_uri(novel),
        "publicKey": {
            "id": series_key_id(novel),
            "owner": series_id,
            "publicKeyPem": novel.public_key or "",
        },
        "published": _ap_datetime(novel.created_at),
        "updated": _ap_datetime(novel.updated_at),
        "sensitive": bool(novel.is_sensitive),
        "writ:owner": novel.author.actor_uri(),
        "writ:episodes": series_episodes_uri(novel),
        "writ:episodeCount": int(episode_count or 0),
        "writ:seriesStatus": novel.status or "ongoing",
        "writ:seriesVisibility": novel.visibility or "public",
    }
    if novel.cover_image:
        obj["icon"] = {"type": "Image", "url": _absolute_url(novel.cover_image)}
    tags = _series_tags(novel)
    if tags:
        obj["tag"] = tags
    return obj


def to_ap_episode(episode, include_content: bool = True) -> dict:
    novel = episode.novel
    series_id = series_ap_id(novel)
    attachments = []
    for url in (episode.image_urls or []):
        absolute = _absolute_url(str(url))
        if absolute:
            attachments.append({"type": "Image", "url": absolute})
    if episode.audio_url:
        attachments.append(
            {
                "type": "Audio",
                "mediaType": "audio/mpeg",
                "url": _absolute_url(episode.audio_url),
            }
        )
    obj: dict[str, Any] = {
        "@context": _context(),
        "id": episode_ap_id(episode),
        "type": "Episode",
        "name": episode.title,
        "summary": episode.summary or "",
        "content": "",
        "mediaType": "text/html",
        "url": f"{BASE_URL}/series/{novel.id}/episodes/{episode.id}",
        "attributedTo": novel.author.actor_uri(),
        "writ:series": series_id,
        "writ:episodeNumber": int(episode.episode_number),
        "writ:comment": episode.comment or "",
        "writ:viewMode": episode.view_mode or "text",
        "writ:comicViewMode": episode.comic_view_mode or "paged",
        "writ:readingDirection": episode.reading_direction or "ltr",
        "writ:pageMode": bool(episode.page_mode),
        "writ:imageUrls": [_absolute_url(str(u)) for u in (episode.image_urls or [])],
        "published": _ap_datetime(episode.created_at),
        "updated": _ap_datetime(episode.updated_at),
        "sensitive": bool(novel.is_sensitive),
    }
    if episode.audio_url:
        obj["writ:audioUrl"] = _absolute_url(episode.audio_url)
    if attachments:
        obj["attachment"] = attachments
    tags = _series_tags(novel)
    if tags:
        obj["tag"] = tags
    if include_content:
        content = _absolute_internal_links(episode.content or "")
        if len(content.encode("utf-8")) <= 512_000:
            obj["content"] = content
    return obj


def _create_activity(activity_id: str, actor_uri: str, obj: dict) -> dict:
    return {
        "@context": _context(),
        "id": activity_id,
        "type": "Create",
        "actor": actor_uri,
        "object": obj,
    }


def _update_activity(activity_id: str, actor_uri: str, obj: dict) -> dict:
    return {
        "@context": _context(),
        "id": activity_id,
        "type": "Update",
        "actor": actor_uri,
        "object": obj,
    }


def _delete_activity(activity_id: str, actor_uri: str, object_id: str) -> dict:
    return {
        "@context": _context(),
        "id": activity_id,
        "type": "Delete",
        "actor": actor_uri,
        "object": {
            "id": object_id,
            "type": "Tombstone",
        },
    }


def to_ap_create_series(novel) -> dict:
    return _create_activity(
        f"{BASE_URL}/activities/create/series/{novel.id}",
        series_ap_id(novel),
        to_ap_series(novel),
    )


def to_ap_update_series(novel) -> dict:
    return _update_activity(
        f"{BASE_URL}/activities/update/series/{novel.id}",
        series_ap_id(novel),
        to_ap_series(novel),
    )


def to_ap_delete_series(novel) -> dict:
    return _delete_activity(
        f"{BASE_URL}/activities/delete/series/{novel.id}",
        series_ap_id(novel),
        series_ap_id(novel),
    )


def to_ap_create_episode(episode) -> dict:
    return _create_activity(
        f"{BASE_URL}/activities/create/episode/{episode.id}",
        series_ap_id(episode.novel),
        to_ap_episode(episode),
    )


def to_ap_update_episode(episode) -> dict:
    return _update_activity(
        f"{BASE_URL}/activities/update/episode/{episode.id}",
        series_ap_id(episode.novel),
        to_ap_episode(episode),
    )


def to_ap_delete_episode(episode) -> dict:
    return _delete_activity(
        f"{BASE_URL}/activities/delete/episode/{episode.id}",
        series_ap_id(episode.novel),
        episode_ap_id(episode),
    )
