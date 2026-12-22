"""원격 커스텀 이모지 실패 캐시 회귀 테스트."""

import io
from types import SimpleNamespace

from PIL import Image

from app.core.activitypub import _emoji
from app.db.database import get_session
from app.models import CustomEmoji


def _png(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (width, height), (255, 0, 0, 255)).save(buf, format="PNG")
    return buf.getvalue()


def _clear_fail_cache():
    with _emoji._emoji_fail_lock:
        _emoji._emoji_fail_cache.clear()


def _emoji_tag(keyword: str, url: str, domain: str = "remote.example") -> dict:
    return {
        "type": "Emoji",
        "name": f":{keyword}:",
        "id": f"https://{domain}/emojis/{keyword}",
        "icon": {"type": "Image", "url": url},
    }


def test_download_emoji_accepts_wide_image(monkeypatch):
    _emoji.guard_image()
    monkeypatch.setattr(_emoji, "validate_url", lambda _url: True)
    monkeypatch.setattr(
        _emoji,
        "validated_get",
        lambda *_a, **_k: SimpleNamespace(
            status_code=200,
            headers={"content-type": "image/png"},
            content=_png(100, 10),
            url=SimpleNamespace(path="/emoji.png"),
        ),
    )
    downloaded = _emoji._download_emoji("https://remote.example/emoji.png")
    assert downloaded is not None
    assert downloaded[0].endswith(".png")


def test_download_emoji_accepts_normal_aspect_ratio(monkeypatch):
    _emoji.guard_image()
    monkeypatch.setattr(_emoji, "validate_url", lambda _url: True)
    monkeypatch.setattr(
        _emoji,
        "validated_get",
        lambda *_a, **_k: SimpleNamespace(
            status_code=200,
            headers={"content-type": "image/png"},
            content=_png(32, 32),
            url=SimpleNamespace(path="/emoji.png"),
        ),
    )
    downloaded = _emoji._download_emoji("https://remote.example/emoji.png")
    assert downloaded is not None
    file_name, data, content_type = downloaded
    assert file_name.endswith(".png")
    assert content_type == "image/png"
    assert data == _png(32, 32)


def test_failed_remote_emoji_is_not_redownloaded_for_same_post(monkeypatch):
    _clear_fail_cache()
    calls = []

    def _fail(url):
        calls.append(url)
        return

    monkeypatch.setattr(_emoji, "_download_emoji", _fail)
    tags = [_emoji_tag("wide", "https://remote.example/emoji/wide.png")]
    try:
        assert _emoji._process_emoji_tags(tags) == 0
        assert _emoji._process_emoji_tags(tags) == 0
        assert len(calls) == 1
    finally:
        _clear_fail_cache()


def test_failed_remote_emoji_is_retried_after_ttl(monkeypatch):
    _clear_fail_cache()
    calls = []

    def _fail(url):
        calls.append(url)
        return

    monkeypatch.setattr(_emoji, "_download_emoji", _fail)
    monkeypatch.setattr(_emoji, "_EMOJI_FAIL_TTL", 0.0)
    tags = [_emoji_tag("wide", "https://remote.example/emoji/wide.png")]
    try:
        _emoji._process_emoji_tags(tags)
        _emoji._process_emoji_tags(tags)
        assert len(calls) == 2
    finally:
        _clear_fail_cache()


def test_remote_emoji_updates_when_source_url_changes(monkeypatch, tmp_path):
    _clear_fail_cache()
    storage = _FakeStorage()
    monkeypatch.setattr(_emoji, "S3_ENABLED", False)
    monkeypatch.setattr(_emoji, "EMOJI_DIR", str(tmp_path))
    monkeypatch.setattr(_emoji, "get_storage", lambda: storage)
    downloads = []

    def _download(url):
        downloads.append(url)
        return (f"{len(downloads)}.png", b"png", "image/png")

    monkeypatch.setattr(_emoji, "_download_emoji", _download)
    old_tag = _emoji_tag("wide", "https://remote.example/emoji/old.png")
    new_tag = _emoji_tag("wide", "https://remote.example/emoji/new.png")
    try:
        assert _emoji._process_emoji_tags([old_tag]) == 1
        assert _emoji._process_emoji_tags([old_tag]) == 0
        assert len(downloads) == 1

        assert _emoji._process_emoji_tags([new_tag]) == 1
        assert len(downloads) == 2
        with get_session() as s:
            row = s.query(CustomEmoji).filter_by(keyword="wide", domain="remote.example").one()
            assert row.file_name == "2.png"
            assert row.source_url == new_tag["icon"]["url"]
        assert "emojis/remote/1.png" in storage.deleted
    finally:
        _clear_fail_cache()


class _FakeStorage:
    def __init__(self):
        self.saved = []
        self.deleted = []

    def save(self, key, data, content_type):
        self.saved.append(key)
        return key

    def delete(self, key):
        self.deleted.append(key)
        return True
