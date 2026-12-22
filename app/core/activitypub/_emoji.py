import io
import logging
import os
import re
import threading
import time
import uuid
from urllib.parse import urlparse

from PIL import Image

from app.utils.image import guard_image

guard_image()

import contextlib

from app.config.settings import S3_ENABLED
from app.db.database import get_session
from app.models import CustomEmoji
from app.utils.emoji import EMOJI_DIR, _invalidate_emoji_cache
from app.utils.http import WRIT_USER_AGENT, validate_url, validated_get
from app.utils.storage import get_storage

logger = logging.getLogger("writ.activitypub")

# 실패한 원격 이모지(비율 초과, 다운로드 실패 등)를 기억해 같은 이모지가 글마다
# 다시 다운로드되는 것을 막는다. 서버가 이미지를 고칠 수도 있으므로 TTL 후 재시도한다.
_EMOJI_FAIL_TTL = 1800.0
_EMOJI_FAIL_CACHE_MAX = 4096
_emoji_fail_cache: dict[tuple[str, str, str], float] = {}
_emoji_fail_lock = threading.Lock()


def _emoji_fail_key(keyword: str, domain: str, url: str) -> tuple[str, str, str]:
    return (keyword, domain, url)


def _is_recent_emoji_failure(key: tuple[str, str, str]) -> bool:
    now = time.monotonic()
    with _emoji_fail_lock:
        expires_at = _emoji_fail_cache.get(key)
        if expires_at is None:
            return False
        if expires_at <= now:
            _emoji_fail_cache.pop(key, None)
            return False
        return True


def _remember_emoji_failure(key: tuple[str, str, str]) -> None:
    now = time.monotonic()
    with _emoji_fail_lock:
        if len(_emoji_fail_cache) >= _EMOJI_FAIL_CACHE_MAX:
            for old_key, expires_at in list(_emoji_fail_cache.items()):
                if expires_at <= now:
                    _emoji_fail_cache.pop(old_key, None)
            if len(_emoji_fail_cache) >= _EMOJI_FAIL_CACHE_MAX:
                _emoji_fail_cache.clear()
        _emoji_fail_cache[key] = now + _EMOJI_FAIL_TTL


def _forget_emoji_failure(key: tuple[str, str, str]) -> None:
    with _emoji_fail_lock:
        _emoji_fail_cache.pop(key, None)


def _background_import_emoji(url: str, keyword: str, domain: str):
    """Download and save a remote emoji in the background. GIF/PNG preserved, others converted to WebP."""
    try:
        _resp = validated_get(url, headers={"User-Agent": WRIT_USER_AGENT}, timeout=15)
        if _resp is None or _resp.status_code != 200:
            return
        _ct = _resp.headers.get("content-type", "")
        _ext_from_url = url.rsplit(".", 1)[-1].lower() if "." in url.split("?")[0] else ""
        if "gif" in _ct or _ext_from_url == "gif":
            _ext, _ct_save = "gif", "image/gif"
        elif "png" in _ct or _ext_from_url == "png":
            _ext, _ct_save = "png", "image/png"
        else:
            _img: Image.Image = Image.open(io.BytesIO(_resp.content))
            _img = _img.convert("RGBA") if _img.mode in ("RGBA", "P") else _img.convert("RGB")
            _out = io.BytesIO()
            _img.save(_out, format="WEBP", quality=85)
            _ext, _ct_save = "webp", "image/webp"
            _content = _out.getvalue()
        if _ext in ("gif", "png"):
            _content = _resp.content
        # 같은 shortcode를 쓰는 서버가 여럿일 수 있으므로 파일명에도 도메인/UUID를
        # 넣어 서로의 이미지를 덮어쓰지 않게 한다.
        _fname = f"{uuid.uuid4().hex}.{_ext}"
        get_storage().save(f"emojis/remote/{_fname}", _content, _ct_save)
        with get_session() as _es:
            _existing = _es.query(CustomEmoji).filter_by(keyword=keyword, domain=domain).first()
            if not _existing:
                _es.add(CustomEmoji(keyword=keyword, file_name=_fname, category="remote", domain=domain))
                _es.commit()
                _invalidate_emoji_cache()
    except Exception as e:
        logger.error("Background emoji import failed %s: %s", keyword, e, exc_info=True)


def _parse_emoji_candidates(tags: list) -> list[dict]:
    candidates: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for tag in tags or []:
        if not isinstance(tag, dict) or tag.get("type") != "Emoji":
            continue
        name = tag.get("name", "")
        if not name.startswith(":") or not name.endswith(":"):
            continue
        keyword = name[1:-1].strip().lower().replace(" ", "_")
        if not keyword or not re.match(r'^[a-z0-9_]+$', keyword):
            continue
        icon = tag.get("icon", {})
        if isinstance(icon, list):
            icon = icon[0] if icon else {}
        img_url = ""
        if isinstance(icon, dict):
            img_url = icon.get("url", "") or icon.get("href", "")
        elif isinstance(icon, str):
            img_url = icon
        if not img_url or not img_url.startswith("http"):
            continue
        emoji_id = tag.get("id", "")
        domain = urlparse(emoji_id).netloc if emoji_id else ""
        key = (keyword, domain)
        if key in seen:
            continue
        seen.add(key)
        candidates.append({"keyword": keyword, "domain": domain, "url": img_url})
    return candidates


def _emoji_exists(keyword: str, domain: str) -> bool:
    with get_session() as s:
        return s.query(CustomEmoji.id).filter_by(keyword=keyword, domain=domain).first() is not None


def _download_emoji(url: str) -> tuple[str, bytes, str] | None:
    """이모지 이미지를 내려받아 저장 가능한 형태로 만든다. DB 세션은 잡지 않는다."""
    if not validate_url(url):
        return None
    resp = validated_get(url, timeout=15)
    if resp.status_code != 200:
        return None
    ext = "png"
    ct = resp.headers.get("content-type", "")
    if "jpeg" in ct or "jpg" in ct:
        ext = "jpg"
    elif "webp" in ct:
        ext = "webp"
    elif "gif" in ct:
        ext = "gif"
    elif "png" in ct:
        ext = "png"
    else:
        ext = resp.url.path.rsplit(".", 1)[-1].lower() if "." in resp.url.path else "png"
        if ext not in ("png", "jpg", "jpeg", "webp", "gif"):
            ext = "png"
    if ext == "jpeg":
        ext = "jpg"

    tmp = Image.open(io.BytesIO(resp.content))
    w, h = tmp.size
    tmp.close()
    if h > 0 and w / h > 2.0:
        logger.debug("Skipping remote emoji with extreme aspect ratio %sx%s: %s", w, h, url)
        return None

    if ext in ("gif", "png"):
        file_name = f"{uuid.uuid4().hex}.{ext}"
        data = resp.content
        content_type = "image/gif" if ext == "gif" else "image/png"
    else:
        file_name = f"{uuid.uuid4().hex}.webp"
        img: Image.Image = Image.open(io.BytesIO(resp.content))
        img = img.convert("RGBA") if img.mode in ("RGBA", "P") else img.convert("RGB")
        if img.width > 66 or img.height > 66:
            img = img.resize((img.width // 2, img.height // 2), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="WEBP", quality=100)
        data = buf.getvalue()
        content_type = "image/webp"
    return file_name, data, content_type


def _process_emoji_tags(tags: list) -> int:
    """원격 이모지 태그를 처리한다.

    네트워크 다운로드 동안 DB 세션/커넥션을 잡지 않는다. inbound 요청이 몰릴 때
    커넥션 풀이 고갈되어 로컬 글 발행까지 막히는 문제를 피하기 위함이다.
    """
    candidates = _parse_emoji_candidates(tags)
    if not candidates:
        return 0
    _storage = get_storage()
    if not S3_ENABLED:
        with contextlib.suppress(Exception):
            os.makedirs(EMOJI_DIR, exist_ok=True)
    remote_dir = os.path.join(EMOJI_DIR, "remote")
    if not S3_ENABLED:
        with contextlib.suppress(Exception):
            os.makedirs(remote_dir, exist_ok=True)

    added = 0
    for candidate in candidates:
        keyword = candidate["keyword"]
        domain = candidate["domain"]
        fail_key = _emoji_fail_key(keyword, domain, candidate["url"])
        if _emoji_exists(keyword, domain) or _is_recent_emoji_failure(fail_key):
            continue
        try:
            downloaded = _download_emoji(candidate["url"])
            if not downloaded:
                _remember_emoji_failure(fail_key)
                continue
            file_name, data, content_type = downloaded
            if not S3_ENABLED:
                with contextlib.suppress(Exception), open(os.path.join(remote_dir, file_name), "wb") as f:
                    f.write(data)
            with contextlib.suppress(Exception):
                _storage.save(f"emojis/remote/{file_name}", data, content_type)
            with get_session() as s:
                if s.query(CustomEmoji.id).filter_by(keyword=keyword, domain=domain).first():
                    _forget_emoji_failure(fail_key)
                    continue
                s.add(CustomEmoji(
                    keyword=keyword,
                    file_name=file_name,
                    category="remote",
                    aliases=[],
                    source_url=candidate["url"],
                    domain=domain,
                ))
                s.commit()
                added += 1
            _forget_emoji_failure(fail_key)
        except Exception as e:
            _remember_emoji_failure(fail_key)
            logger.error("Failed to process remote emoji %s: %s", keyword, e, exc_info=True)
    if added:
        _invalidate_emoji_cache()
    return added
