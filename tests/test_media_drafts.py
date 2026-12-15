"""Media dedupe, orphan cleanup, and episode draft media playback fields tests."""

import io
import json
import os
import time
from datetime import UTC, datetime, timedelta

import pytest
from PIL import Image

from app.core import workers as workers_module
from app.db.database import get_session
from app.models import Episode, EpisodeDraft, MediaAsset, User
from app.utils.media_refs import collect_referenced_media_keys
from app.utils.storage import LocalStorage


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path, monkeypatch):
    """테스트가 실제 uploads/ 디렉터리의 파일을 지우지 않도록 격리한다."""
    import app.core.workers as workers_mod
    import app.utils.media_refs as media_refs_mod
    import app.utils.media_store as media_store_mod

    storage = LocalStorage(base_dir=str(tmp_path / "uploads"), url_prefix="/uploads")
    monkeypatch.setattr(media_store_mod, "get_storage", lambda: storage)
    monkeypatch.setattr(media_refs_mod, "get_storage", lambda: storage)
    monkeypatch.setattr(workers_mod, "get_storage", lambda: storage)
    return storage


def _png_bytes(color):
    buf = io.BytesIO()
    Image.new("RGBA", (4, 4), color).save(buf, format="PNG")
    return buf.getvalue()


def _upload(client, cookie, filename, data, content_type):
    return client.post(
        "/api/media/upload",
        files={"file": (filename, data, content_type)},
        cookies=cookie,
    )


def _create_series(client, cookie, title="Draft Series"):
    r = client.post(
        "/api/series/new",
        data={"title": title, "description": "", "tags": "", "visibility": "public", "status": "ongoing"},
        cookies=cookie,
    )
    assert r.status_code == 200
    return r.json()["novel_id"]


def _save_draft(client, cookie, novel_id, **fields):
    data = {"title": "draft", "visibility": "public", **fields}
    r = client.post(f"/api/series/{novel_id}/drafts", data=data, cookies=cookie)
    assert r.status_code == 200, r.text
    return r.json()["draft_id"]


def _sync_spawn(monkeypatch):
    import app.routes.api._episodes as episodes_module

    monkeypatch.setattr(episodes_module, "spawn", lambda fn, *args, **kwargs: fn(*args, **kwargs))


def test_media_upload_deduplicates_same_bytes(client, auth_cookie):
    _user, cookie = auth_cookie("alice")
    image = _png_bytes("red")

    first = _upload(client, cookie, "a.png", image, "image/png")
    second = _upload(client, cookie, "b.png", image, "image/png")
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["url"] == second.json()["url"]
    assert first.json()["type"] == "image"

    other = _upload(client, cookie, "c.png", _png_bytes("blue"), "image/png")
    assert other.status_code == 200
    assert other.json()["url"] != first.json()["url"]

    with get_session() as s:
        assert s.query(MediaAsset).count() == 2


def test_media_upload_reuses_hash_after_missing_file(client, auth_cookie, isolated_storage):
    _user, cookie = auth_cookie("alice")
    image = _png_bytes("green")
    storage = isolated_storage

    first = _upload(client, cookie, "a.png", image, "image/png").json()
    key = storage.key_from_url(first["url"])
    assert key
    storage.delete(key)

    second = _upload(client, cookie, "a.png", image, "image/png").json()
    assert second["url"] != first["url"]
    assert storage.exists(storage.key_from_url(second["url"]))
    with get_session() as s:
        assets = s.query(MediaAsset).all()
        assert len(assets) == 1
        assert assets[0].url == second["url"]


def test_comic_draft_roundtrip_preserves_mode_media_audio(client, auth_cookie):
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)

    image_url = _upload(client, cookie, "p1.png", _png_bytes("red"), "image/png").json()["url"]
    audio_url = _upload(client, cookie, "bgm.mp3", b"fake-mp3-data", "audio/mpeg").json()["url"]

    draft_id = _save_draft(
        client,
        cookie,
        novel_id,
        title="만화 초안",
        view_mode="comic",
        comic_view_mode="scroll",
        image_urls=json.dumps([image_url]),
        reading_direction="rtl",
        page_mode="true",
        audio_url=audio_url,
    )

    drafts = client.get(f"/api/series/{novel_id}/drafts", cookies=cookie).json()["drafts"]
    draft = next(d for d in drafts if d["id"] == draft_id)
    assert draft["view_mode"] == "comic"
    assert draft["comic_view_mode"] == "scroll"
    assert draft["image_urls"] == [image_url]
    assert draft["reading_direction"] == "rtl"
    assert draft["page_mode"] is True
    assert draft["audio_url"] == audio_url

    with get_session() as s:
        row = s.get(EpisodeDraft, draft_id)
        assert row.view_mode == "comic"
        assert row.image_urls == [image_url]
        assert row.audio_url == audio_url


def test_text_draft_preserves_audio(client, auth_cookie):
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)
    audio_url = _upload(client, cookie, "bgm.mp3", b"other-audio", "audio/mpeg").json()["url"]
    draft_id = _save_draft(
        client,
        cookie,
        novel_id,
        title="글 초안",
        view_mode="text",
        content="<p>hello</p>",
        audio_url=audio_url,
    )
    drafts = client.get(f"/api/series/{novel_id}/drafts", cookies=cookie).json()["drafts"]
    draft = next(d for d in drafts if d["id"] == draft_id)
    assert draft["view_mode"] == "text"
    assert draft["audio_url"] == audio_url
    assert draft["image_urls"] == []


def test_live_draft_media_is_referenced_and_protected(client, auth_cookie, isolated_storage):
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)
    image_url = _upload(client, cookie, "p1.png", _png_bytes("purple"), "image/png").json()["url"]
    audio_url = _upload(client, cookie, "bgm.mp3", b"draft-protected-audio", "audio/mpeg").json()["url"]

    _save_draft(
        client,
        cookie,
        novel_id,
        view_mode="comic",
        image_urls=json.dumps([image_url]),
        audio_url=audio_url,
    )

    storage = isolated_storage
    with get_session() as s:
        used = collect_referenced_media_keys(s, storage)
    assert storage.key_from_url(image_url) in used
    assert storage.key_from_url(audio_url) in used

    # 고아 정리 워커를 강제로 돌려도 살아 있는 초안의 파일은 남아야 한다.
    workers_module._cleanup_orphan_media_once(storage, now=time.time() + 365 * 24 * 3600)
    assert storage.exists(storage.key_from_url(image_url))
    assert storage.exists(storage.key_from_url(audio_url))


def test_delete_draft_removes_media_and_asset_rows(client, auth_cookie, monkeypatch, isolated_storage):
    _sync_spawn(monkeypatch)
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)
    image_url = _upload(client, cookie, "p1.png", _png_bytes("orange"), "image/png").json()["url"]
    audio_url = _upload(client, cookie, "bgm.mp3", b"delete-me-audio", "audio/mpeg").json()["url"]
    storage = isolated_storage

    draft_id = _save_draft(
        client,
        cookie,
        novel_id,
        view_mode="comic",
        image_urls=json.dumps([image_url]),
        audio_url=audio_url,
    )

    r = client.post(f"/api/series/{novel_id}/drafts/{draft_id}/delete", cookies=cookie)
    assert r.status_code == 200
    assert not storage.exists(storage.key_from_url(image_url))
    assert not storage.exists(storage.key_from_url(audio_url))
    with get_session() as s:
        assert s.query(MediaAsset).count() == 0


def test_deleting_draft_keeps_media_shared_with_episode(client, auth_cookie, monkeypatch, isolated_storage):
    _sync_spawn(monkeypatch)
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)
    image_url = _upload(client, cookie, "p1.png", _png_bytes("cyan"), "image/png").json()["url"]
    audio_url = _upload(client, cookie, "bgm.mp3", b"shared-audio", "audio/mpeg").json()["url"]
    storage = isolated_storage

    r = client.post(
        f"/api/series/{novel_id}/episodes/new",
        data={
            "title": "Episode",
            "content": "<p>body</p>",
            "view_mode": "text",
            "audio_url": audio_url,
            "is_published": "true",
        },
        cookies=cookie,
    )
    assert r.status_code == 200
    episode_id = r.json()["episode_id"]
    with get_session() as s:
        ep = s.get(Episode, episode_id)
        assert ep.audio_url == audio_url
        ep.content = f'<p>body</p><img src="{image_url}">'
        s.commit()

    draft_id = _save_draft(
        client,
        cookie,
        novel_id,
        episode_id=str(episode_id),
        view_mode="comic",
        image_urls=json.dumps([image_url]),
        audio_url=audio_url,
    )
    assert client.post(f"/api/series/{novel_id}/drafts/{draft_id}/delete", cookies=cookie).status_code == 200

    assert storage.exists(storage.key_from_url(image_url))
    assert storage.exists(storage.key_from_url(audio_url))
    with get_session() as s:
        assert s.query(MediaAsset).count() == 2


def test_evicted_draft_cleans_its_media(client, auth_cookie, monkeypatch, isolated_storage):
    _sync_spawn(monkeypatch)
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)
    storage = isolated_storage
    base = datetime.now(UTC) - timedelta(days=10)
    with get_session() as s:
        user = s.query(User).filter_by(username="alice").one()
        for i in range(5):
            key = f"media/test-evict-{i}.webp"
            if i == 0:
                storage.save(key, b"evict-data-0")
            s.add(EpisodeDraft(
                user_id=user.id,
                novel_id=novel_id,
                title=f"old {i}",
                image_urls=[storage.url(key)] if i == 0 else [],
                updated_at=base + timedelta(minutes=i),
            ))
        s.commit()

    new_id = _save_draft(client, cookie, novel_id, title="new draft")
    assert new_id
    assert not storage.exists("media/test-evict-0.webp")
    with get_session() as s:
        assert s.query(EpisodeDraft).count() == 5


def test_episode_edit_audio_url_replaces_and_cleans_old(client, auth_cookie, monkeypatch, isolated_storage):
    _sync_spawn(monkeypatch)
    _user, cookie = auth_cookie("alice")
    novel_id = _create_series(client, cookie)
    storage = isolated_storage
    first_audio = _upload(client, cookie, "one.mp3", b"first-audio", "audio/mpeg").json()["url"]
    second_audio = _upload(client, cookie, "two.mp3", b"second-audio", "audio/mpeg").json()["url"]

    ep_id = client.post(
        f"/api/series/{novel_id}/episodes/new",
        data={"title": "Ch", "content": "<p>x</p>", "audio_url": first_audio, "is_published": "true"},
        cookies=cookie,
    ).json()["episode_id"]
    with get_session() as s:
        assert s.get(Episode, ep_id).audio_url == first_audio

    r = client.post(
        f"/api/series/{novel_id}/episodes/{ep_id}/edit",
        data={"title": "Ch", "content": "<p>x</p>", "audio_url": second_audio, "is_published": "true"},
        cookies=cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        assert s.get(Episode, ep_id).audio_url == second_audio
    assert not storage.exists(storage.key_from_url(first_audio))
    assert storage.exists(storage.key_from_url(second_audio))

    r = client.post(
        f"/api/series/{novel_id}/episodes/{ep_id}/edit",
        data={"title": "Ch", "content": "<p>x</p>", "remove_audio": "true", "is_published": "true"},
        cookies=cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        assert s.get(Episode, ep_id).audio_url == ""
    assert not storage.exists(storage.key_from_url(second_audio))


def test_orphan_cleanup_scans_legacy_episode_audio(client, auth_cookie, isolated_storage):
    _user, cookie = auth_cookie("alice")
    storage = isolated_storage
    legacy_key = "episodes/audio/legacy-orphan.mp3"
    kept_key = "episodes/audio/legacy-kept.mp3"
    storage.save(legacy_key, b"legacy-orphan")
    storage.save(kept_key, b"legacy-kept")
    old_time = time.time() - 60 * 24 * 3600
    os.utime(os.path.join(storage.base_dir, legacy_key), (old_time, old_time))
    os.utime(os.path.join(storage.base_dir, kept_key), (old_time, old_time))

    novel_id = _create_series(client, cookie)
    kept_url = storage.url(kept_key)
    with get_session() as s:
        s.add(Episode(
            novel_id=novel_id,
            episode_number=1,
            title="legacy",
            content="<p>x</p>",
            audio_url=kept_url,
        ))
        s.add(MediaAsset(
            sha256="legacyorphansha",
            storage_key=legacy_key,
            url=storage.url(legacy_key),
            media_type="audio",
        ))
        s.commit()

    try:
        deleted = workers_module._cleanup_orphan_media_once(storage, now=time.time())
        assert deleted == 1
        assert not storage.exists(legacy_key)
        assert storage.exists(kept_key)
        with get_session() as s:
            assert s.query(MediaAsset).filter_by(storage_key=legacy_key).first() is None
    finally:
        storage.delete(legacy_key)
        storage.delete(kept_key)
