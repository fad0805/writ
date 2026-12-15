"""Uploaded media storage with content-hash dedupe.

``store_media_upload`` validates the upload, hashes the original bytes and
reuses an existing ``media_assets`` URL when the same file is uploaded again.
The media_assets row is removed together with the stored file when the file is
no longer referenced (see ``app.utils.media_refs`` and the orphan worker).
"""
from __future__ import annotations

import hashlib
import io
from uuid import uuid4

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, ImageSequence
from sqlalchemy.exc import IntegrityError

from app.db.database import get_session
from app.models import MediaAsset
from app.utils.storage import get_storage
from app.utils.upload import MAX_IMAGE_SIZE, _validate_upload


def _encode_image(raw: bytes) -> bytes:
    try:
        img: Image.Image = Image.open(io.BytesIO(raw))
    except (Image.DecompressionBombError, ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail="미디어 이미지 해상도가 너무 큽니다.") from exc
    buf = io.BytesIO()
    if getattr(img, "is_animated", False) and getattr(img, "n_frames", 1) > 1:
        frames: list[Image.Image] = []
        durations: list[int] = []
        for frame in ImageSequence.Iterator(img):
            durations.append(frame.info.get("duration", 100) or 100)
            frames.append(frame.convert("RGBA"))
        frames[0].save(
            buf,
            "WEBP",
            save_all=True,
            append_images=frames[1:],
            duration=durations,
            loop=img.info.get("loop", 0) or 0,
            quality=85,
        )
    else:
        img = ImageOps.exif_transpose(img) or img
        img.save(buf, "WEBP", quality=85, lossless=(img.mode == "RGBA"))
    return buf.getvalue()


def _asset_response(asset: MediaAsset) -> dict:
    return {
        "url": asset.url,
        "type": asset.media_type,
        "sha256": asset.sha256,
    }


def store_media_upload(
    file: UploadFile,
    *,
    allow_video: bool = True,
    allow_audio: bool = True,
    max_size: int = MAX_IMAGE_SIZE,
    label: str = "미디어",
) -> dict:
    ext, is_image, _is_video, is_audio = _validate_upload(
        file,
        allow_video=allow_video,
        allow_audio=allow_audio,
        max_size=max_size,
        label=label,
    )
    raw = file.file.read()
    if not raw:
        raise HTTPException(status_code=400, detail=f"{label}: 빈 파일입니다")
    digest = hashlib.sha256(raw).hexdigest()
    media_type = "image" if is_image else "audio" if is_audio else "video"
    storage = get_storage()

    existing: MediaAsset | None = None
    with get_session() as s:
        asset = s.query(MediaAsset).filter_by(sha256=digest).first()
        if asset is not None:
            if storage.exists(asset.storage_key):
                return _asset_response(asset)
            # 파일만 사라진 stale 행은 지우고 다시 저장한다.
            s.delete(asset)
            s.commit()

    if is_image:
        data = _encode_image(raw)
        key = f"media/{uuid4().hex}.webp"
        content_type = "image/webp"
    else:
        data = raw
        key = f"media/{uuid4().hex}{ext}"
        content_type = (file.content_type or "").lower() or "application/octet-stream"
    storage.save(key, data, content_type)
    url = storage.url(key)

    with get_session() as s:
        try:
            existing = s.query(MediaAsset).filter_by(sha256=digest).first()
            if existing is not None and storage.exists(existing.storage_key):
                response = _asset_response(existing)
                s.rollback()
                storage.delete(key)
                return response
            if existing is not None:
                s.delete(existing)
                s.flush()
            s.add(MediaAsset(
                sha256=digest,
                storage_key=key,
                url=url,
                media_type=media_type,
                size=len(data),
                content_type=content_type[:128],
            ))
            s.commit()
        except IntegrityError:
            s.rollback()
            storage.delete(key)
            existing = s.query(MediaAsset).filter_by(sha256=digest).first()
            if existing is not None and storage.exists(existing.storage_key):
                return _asset_response(existing)
            raise

    return {
        "url": url,
        "type": media_type,
        "sha256": digest,
    }
