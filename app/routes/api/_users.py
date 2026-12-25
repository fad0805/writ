"""User profile, search, and media endpoints extracted from _core.py."""
import io
import json
import logging
from urllib.parse import urlparse
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from PIL import Image, ImageOps
from sqlalchemy import desc, func, or_, select, text
from sqlalchemy.orm import selectinload

from app.utils.image import guard_image
from app.utils.reactions import build_reactions_map

guard_image()

import contextlib

from app.core.activitypub import _broadcast_update_actor, _resolve_actor
from app.core.activitypub._inbound_series import (
    maybe_sync_remote_series,
    sync_remote_series,
)
from app.core.auth import get_current_user, require_active_auth
from app.core.threads import spawn
from app.core.visibility import _can_view
from app.db.database import get_session, username_prefix_like
from app.models import Bookmark, Boost, Follow, Like, Novel, Post, User, UserBlock, UserMute, Vote
from app.routes.api._novels import _apply_latest_activity_order, _novels_json
from app.serializers import _post_json, _user_json
from app.utils.storage import _cleanup_avatars, get_storage
from app.utils.upload import MAX_AVATAR_SIZE, _validate_upload

logger = logging.getLogger("writ.api.users")

users_router = APIRouter()


@users_router.get("/search/users")
def api_users_autocomplete(request: Request, q: str = Query("")):
    user = get_current_user(request)
    query = q.strip().lstrip("@")
    if not query:
        return {"users": []}
    with get_session() as s:
        matches = s.query(User).filter(
            User.is_suspended == False,
            User.is_deactivated == False,
            username_prefix_like(User.username, query),
        ).limit(5).all()
        if not matches:
            return {"users": []}
        following_ids = {f.following_id for f in s.query(Follow).filter_by(
            follower_id=user.id, accepted=True
        ).all()} if user else set()
        mentioned_ids = set()
        if user:
            recent_posts = s.query(Post.mentioned_user_ids).filter(
                Post.author_id == user.id,
                Post.mentioned_user_ids != None,
            ).order_by(desc(Post.created_at)).limit(50).all()
            for row in recent_posts:
                mids = row[0]
                if isinstance(mids, list):
                    for mid in mids:
                        if isinstance(mid, int):
                            mentioned_ids.add(mid)
        {m.id for m in matches}
        follows_mentioned = sorted(
            [m for m in matches if m.id in following_ids and m.id in mentioned_ids],
            key=lambda m: (m.display_name or m.username).lower()
        )
        follows_only = sorted(
            [m for m in matches if m.id in following_ids and m.id not in mentioned_ids],
            key=lambda m: (m.display_name or m.username).lower()
        )
        mentioned_only = sorted(
            [m for m in matches if m.id not in following_ids and m.id in mentioned_ids],
            key=lambda m: (m.display_name or m.username).lower()
        )
        others = sorted(
            [m for m in matches if m.id not in following_ids and m.id not in mentioned_ids],
            key=lambda m: (m.display_name or m.username).lower()
        )
        ordered = follows_mentioned + follows_only + mentioned_only + others
        return {"users": [_user_json(u) for u in ordered]}


@users_router.get("/users/{username}")
def api_get_profile(request: Request, username: str, offset: int = 0, limit: int = 10):
    user = get_current_user(request)
    if "@" in username:
        parts = username.split("@")
        if len(parts) == 2:
            remote_user, remote_domain = parts
            actor_url = f"https://{remote_domain}/@{remote_user}"
            with contextlib.suppress(Exception):
                spawn(_resolve_actor, actor_url)

    # 원격 프로필은 열 때마다 첫 페이지 시리즈를 동기화해,
    # 첫 로딩/새로고침 모두 최신 시리즈 목록을 함께 반환한다.
    remote_id = None
    with get_session() as _pre:
        _profile = _pre.query(User).filter_by(username=username, is_remote=True).first()
        if _profile:
            remote_id = _profile.id
    if remote_id is not None:
        sync_remote_series(remote_id, max_pages=1, timeout=3)
        maybe_sync_remote_series(remote_id)

    with get_session() as s:
        profile = s.query(User).filter_by(username=username).first()
        if not profile:
            raise HTTPException(status_code=404, detail="User not found")
        is_deactivated = getattr(profile, 'is_deactivated', False) or False
        is_suspended = getattr(profile, 'is_suspended', False) or False
        is_viewer_owner = user and profile.id == user.id
        if (is_deactivated or is_suspended) and not is_viewer_owner:
            profile_json = _user_json(profile)
            if is_suspended:
                # 정지된 계정은 프로필 소개/커스텀 필드/가입일 등 내용을 노출하지 않는다.
                profile_json["summary"] = ""
                profile_json["custom_fields"] = []
                profile_json["profile_hashtags"] = []
                profile_json["header"] = ""
                profile_json["created_at"] = None
            return {
                "profile": profile_json,
                "posts": [],
                "novels": [],
                "followers": [],
                "following": [],
                "total_posts": 0,
                "followers_count": 0,
                "following_count": 0,
                "is_following": False,
                "is_follow_pending": False,
                "has_pending_follower": False,
                "is_follower": False,
                "is_mine": False,
                "is_muted": False,
                "is_blocked": False,
                "am_i_blocked": False,
                "has_more": False,
                "offset": offset,
                "pinned_posts_data": [],
                "pinned_series_data": [],
            }
        boosted_ids = [b.post_id for b in s.query(Boost).filter_by(user_id=profile.id).all()]
        boost_subq = select(Boost.created_at).where(
            Boost.user_id == profile.id, Boost.post_id == Post.id
        ).correlate(Post).scalar_subquery()
        alive_post_ids = select(Post.id).where(Post.is_deleted == False)
        posts = s.query(Post).options(
            selectinload(Post.author),
            selectinload(Post.parent),
        ).filter(
            or_(
                Post.author_id == profile.id,
                Post.id.in_(boosted_ids),
            ),
            Post.is_deleted == False,
            or_(Post.boost_of_id.is_(None), Post.boost_of_id.in_(alive_post_ids)),
        ).order_by(
            desc(func.coalesce(boost_subq, Post.created_at))
        ).offset(offset).limit(limit + 1).all()
        has_more = len(posts) > limit
        posts = [p for p in posts[:limit] if _can_view(p, user, s)]
        seen_ids = set()
        deduped = []
        pending_boosts = {}
        for p in posts:
            if p.boost_of_id:
                pending_boosts[p.boost_of_id] = p
            elif p.id in seen_ids:
                continue
            else:
                seen_ids.add(p.id)
                deduped.append(p)
        for boost_of_id, bp in pending_boosts.items():
            if bp.author_id == profile.id:
                continue
            inserted = False
            for i, d in enumerate(deduped):
                if d.id == boost_of_id:
                    deduped.insert(i + 1, bp)
                    inserted = True
                    break
            if not inserted:
                deduped.append(bp)
        posts = deduped
        total_posts = s.query(Post).filter(
            or_(
                Post.author_id == profile.id,
                Post.id.in_(boosted_ids),
            ),
            Post.is_deleted == False,
        ).count()
        followers_count = s.query(Follow).filter_by(following_id=profile.id, accepted=True).count()
        following_count = s.query(Follow).filter_by(follower_id=profile.id, accepted=True).count()
        is_muted = s.query(UserMute).filter_by(user_id=user.id, target_user_id=profile.id).first() is not None if user else False
        is_blocked = s.query(UserBlock).filter_by(user_id=user.id, target_user_id=profile.id).first() is not None if user else False
        am_i_blocked = s.query(UserBlock).filter_by(user_id=profile.id, target_user_id=user.id).first() is not None if user else False
        is_following = s.query(Follow).filter_by(
            follower_id=user.id, following_id=profile.id, accepted=True
        ).first() is not None if user else False
        is_follow_pending = s.query(Follow).filter_by(
            follower_id=user.id, following_id=profile.id, accepted=False
        ).first() is not None if user else False
        notify_on_post = False
        show_boosts = True
        if is_following and user:
            follow_rel = s.query(Follow).filter_by(
                follower_id=user.id, following_id=profile.id, accepted=True
            ).first()
            if follow_rel:
                notify_on_post = follow_rel.notify_on_post
                show_boosts = follow_rel.show_boosts
        has_pending_follower = s.query(Follow).filter_by(
            follower_id=profile.id, following_id=user.id, accepted=False
        ).first() is not None if user else False
        is_follower = s.query(Follow).filter_by(
            follower_id=profile.id, following_id=user.id, accepted=True
        ).first() is not None if user else False
        novels_q = s.query(Novel).filter_by(author_id=profile.id, is_deleted=False)
        if not user or profile.id != user.id:
            novels_q = novels_q.filter(Novel.visibility != "private")
        novels = _apply_latest_activity_order(novels_q, s).all()
        show_follows = user and (profile.id == user.id or profile.follow_list_visibility != "private")
        followers = s.query(Follow).filter_by(following_id=profile.id, accepted=True).order_by(desc(Follow.created_at)).limit(20).all() if show_follows else []
        following = s.query(Follow).filter_by(follower_id=profile.id, accepted=True).order_by(desc(Follow.created_at)).limit(20).all() if show_follows else []
        _all_post_ids_set: set[int] = {int(p.id) for p in posts}
        for _p in posts:
            if _p.boost_of_id:
                _all_post_ids_set.add(int(_p.boost_of_id))
        _all_post_ids = list(_all_post_ids_set | {int(pp) for pp in list(profile.pinned_posts or [])})
        if user and _all_post_ids:
            _liked_ids = {like.post_id for like in s.query(Like).filter(Like.user_id == user.id, Like.post_id.in_(_all_post_ids)).all()}
            _boosted_ids = {boost.post_id for boost in s.query(Boost).filter(Boost.user_id == user.id, Boost.post_id.in_(_all_post_ids)).all()}
            _bookmarked_ids = {bm.post_id for bm in s.query(Bookmark).filter(Bookmark.user_id == user.id, Bookmark.post_id.in_(_all_post_ids)).all()}
            _vote_map = {}
            for v in s.query(Vote).filter(Vote.user_id == user.id, Vote.post_id.in_(_all_post_ids)).all():
                _vote_map[v.post_id] = v.option_index
            _my_reaction_map = {}
            for like in s.query(Like).filter(Like.user_id == user.id, Like.post_id.in_(_all_post_ids), Like.reaction.isnot(None)).all():
                _my_reaction_map[like.post_id] = like.reaction
            _reactions_map: dict = {}
            _reactions_map = build_reactions_map(s, _all_post_ids)
            all_mentioned_ids = set()
            _posts_for_mentions = s.query(Post).filter(Post.id.in_(_all_post_ids)).all()
            for pp in _posts_for_mentions:
                if pp.mentioned_user_ids:
                    all_mentioned_ids.update(pp.mentioned_user_ids)
            _mentioned_users_map = {}
            if all_mentioned_ids:
                _mu = {}
                for _um in s.query(User).filter(User.id.in_(all_mentioned_ids)).all():
                    if _um.is_remote and _um.remote_url:
                        _name = _um.username.split("@")[0]
                        _domain = urlparse(_um.remote_url).hostname or ""
                        _mu[_um.id] = f"{_name}@{_domain}"
                    else:
                        _mu[_um.id] = _um.username
                for pp in _posts_for_mentions:
                    if pp.mentioned_user_ids:
                        _mentioned_users_map[pp.id] = [_mu.get(mid, "?") for mid in pp.mentioned_user_ids if mid in _mu]
                    else:
                        _mentioned_users_map[pp.id] = []
        else:
            _liked_ids = _boosted_ids = _bookmarked_ids = set()
            _vote_map = _my_reaction_map = _reactions_map = _mentioned_users_map = {}
        _boost_originals = {}
        _boost_pointer_ids = {p.boost_of_id for p in posts if p.boost_of_id}
        if _boost_pointer_ids:
            for _orig in s.query(Post).options(selectinload(Post.author)).filter(Post.id.in_(_boost_pointer_ids), Post.is_deleted == False).all():
                _boost_originals[_orig.id] = _orig
        _pj_kwargs = {"_liked_ids": _liked_ids, "_boosted_ids": _boosted_ids, "_bookmarked_ids": _bookmarked_ids,
                          "_vote_map": _vote_map, "_my_reaction_map": _my_reaction_map,
                          "_reactions_map": _reactions_map,
                          "_mentioned_users_map": _mentioned_users_map,
                          "_boost_originals": _boost_originals}
        _pinned_novels = s.query(Novel).filter(Novel.id.in_(profile.pinned_series or []), Novel.is_deleted == False).all() if profile.pinned_series else []
        _pinned_posts = s.query(Post).filter(Post.id.in_(profile.pinned_posts or []), Post.is_deleted == False).all() if profile.pinned_posts else []
        return {
            "profile": _user_json(profile),
            "posts": [_post_json(p, s, user, **_pj_kwargs) for p in posts],
            "novels": _novels_json(s, novels),
            "followers": [{"user": _user_json(f.follower)} for f in (followers if show_follows else [])],
            "following": [{"user": _user_json(f.following)} for f in (following if show_follows else [])],
            "total_posts": total_posts,
            "followers_count": followers_count if show_follows else 0,
            "following_count": following_count if show_follows else 0,
            "is_following": is_following,
            "is_follow_pending": is_follow_pending,
            "notify_on_post": notify_on_post,
            "show_boosts": show_boosts,
            "has_pending_follower": has_pending_follower,
            "is_follower": is_follower,
            "is_mine": profile.id == user.id if user else False,
            "is_muted": is_muted,
            "is_blocked": is_blocked,
            "am_i_blocked": am_i_blocked,
            "has_more": has_more,
            "offset": offset,
            "pinned_posts_data": [_post_json(p, s, user, **_pj_kwargs) for p in _pinned_posts if _can_view(p, user, s)],
            "pinned_series_data": _novels_json(s, _pinned_novels),
        }


def _page_follow_users(s, profile, user, *, follower_of_id, follow_of_id, limit, offset):
    """팔로워/팔로잉을 페이지네이션으로 반환. 공통 로직을 공유한다."""
    if getattr(profile, 'is_suspended', False) or getattr(profile, 'is_deactivated', False):
        return {"users": [], "has_more": False, "total": 0}
    if not (user and (profile.id == user.id or profile.follow_list_visibility != "private")):
        return {"users": [], "has_more": False, "total": 0}
    base = s.query(Follow).filter_by(accepted=True).order_by(desc(Follow.created_at))
    if follower_of_id:
        base = base.filter_by(following_id=follower_of_id)
        id_col = Follow.follower_id
    else:
        base = base.filter_by(follower_id=follow_of_id)
        id_col = Follow.following_id
    rows = base.with_entities(id_col).offset(offset).limit(limit + 1).all()
    ids = [r[0] for r in rows]
    has_more = len(ids) > limit
    ids = ids[:limit]
    if not ids:
        return {"users": [], "has_more": has_more, "total": 0}
    umap = {u.id: u for u in s.query(User).filter(User.id.in_(ids)).all()}
    users = [_user_json(umap[i]) for i in ids if i in umap]
    total = s.query(Follow).filter(
        (Follow.following_id == follower_of_id) if follower_of_id else (Follow.follower_id == follow_of_id),
        Follow.accepted == True,
    ).count()
    return {"users": users, "has_more": has_more, "total": total}


@users_router.get("/users/{username}/followers")
def api_user_followers(request: Request, username: str, limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0)):
    """프로필 팔로워 목록 페이지네이션 — 기존 프로필 응답의 20명 제한을 보완한다."""
    user = get_current_user(request)
    with get_session() as s:
        profile = s.query(User).filter_by(username=username).first()
        if not profile:
            raise HTTPException(status_code=404, detail="User not found")
        return _page_follow_users(s, profile, user, follower_of_id=profile.id, follow_of_id=None, limit=limit, offset=offset)


@users_router.get("/users/{username}/following")
def api_user_following(request: Request, username: str, limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0)):
    """프로필 팔로잉 목록 페이지네이션 — 기존 프로필 응답의 20명 제한을 보완한다."""
    user = get_current_user(request)
    with get_session() as s:
        profile = s.query(User).filter_by(username=username).first()
        if not profile:
            raise HTTPException(status_code=404, detail="User not found")
        return _page_follow_users(s, profile, user, follower_of_id=None, follow_of_id=profile.id, limit=limit, offset=offset)


@users_router.get("/users/{username}/media")
def api_user_media(request: Request, username: str, limit: int = Query(12, le=100), offset: int = Query(0)):
    user = get_current_user(request)
    with get_session() as s:
        profile = s.query(User).filter_by(username=username).first()
        if not profile:
            raise HTTPException(status_code=404, detail="User not found")
        if getattr(profile, 'is_suspended', False) or getattr(profile, 'is_deactivated', False):
            return {"posts": [], "has_more": False}
        rows = s.execute(
            text("SELECT id FROM posts WHERE author_id = :aid AND is_deleted = FALSE AND CAST(media_attachments AS TEXT) NOT IN ('null', '[]') ORDER BY created_at DESC LIMIT :lim OFFSET :off"),
            {"aid": profile.id, "lim": limit + 1, "off": offset}
        ).fetchall()
        post_ids = [r[0] for r in rows]
        has_more = len(post_ids) > limit
        post_ids = post_ids[:limit]
        if not post_ids:
            return {"posts": [], "has_more": False}
        posts = s.query(Post).options(selectinload(Post.author)).filter(Post.id.in_(post_ids)).all()
        posts = sorted(posts, key=lambda p: post_ids.index(p.id))
        if not has_more:
            total = s.execute(
                text("SELECT COUNT(*) FROM posts WHERE author_id = :aid AND is_deleted = FALSE AND CAST(media_attachments AS TEXT) NOT IN ('null', '[]')"),
                {"aid": profile.id}
            ).scalar()
            has_more = total > offset + limit
        return {"posts": [_post_json(p, s, user) for p in posts if _can_view(p, user, s)], "has_more": has_more}


def _save_profile_image(user_id: int, file: UploadFile, prefix: str, max_size: tuple[int, int], storage) -> str:
    _validate_upload(file, allow_video=False, max_size=MAX_AVATAR_SIZE, label="프로필 이미지")
    key = f"{prefix}/local/u{user_id}_{uuid4().hex[:8]}.webp"
    try:
        img: Image.Image = Image.open(file.file)
    except (Image.DecompressionBombError, ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail="프로필 이미지 해상도가 너무 큽니다.") from exc
    img = ImageOps.exif_transpose(img) or img
    if max_size[0] == max_size[1]:
        size = min(img.size)
        left = (img.width - size) // 2
        top = (img.height - size) // 2
        img = img.crop((left, top, left + size, top + size))
    img.thumbnail(max_size, Image.Resampling.LANCZOS)
    if img.mode in ("RGBA", "P"):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1] if img.mode == "RGBA" else None)
        img = bg
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=100)
    return storage.save(key, out.getvalue(), "image/webp")


@users_router.post("/profile/update")
def api_update_profile(request: Request, display_name: str = Form(""), summary: str = Form(""),
                       image: UploadFile = File(None), header_image: UploadFile = File(None),
                       custom_fields: str = Form("[]"), profile_hashtags: str = Form("[]"),
                       remove_avatar: bool = Form(False), remove_header: bool = Form(False)):
    user = require_active_auth(request)
    storage = get_storage()
    with get_session() as s:
        db = s.query(User).filter_by(id=user.id).first()
        db.display_name = display_name
        db.summary = summary
        if remove_avatar:
            old = db.profile_image
            db.profile_image = ""
            s.flush()
            if old:
                storage.delete(old)
        elif image and image.filename:
            new_url = _save_profile_image(user.id, image, "avatars", (400, 400), storage)
            old = db.profile_image
            db.profile_image = new_url
            s.flush()
            if old:
                storage.delete(old)
        if remove_header:
            old = db.header_image
            db.header_image = ""
            s.flush()
            if old:
                storage.delete(old)
        elif header_image and header_image.filename:
            new_url = _save_profile_image(user.id, header_image, "headers", (1500, 500), storage)
            old = db.header_image
            db.header_image = new_url
            s.flush()
            if old:
                storage.delete(old)
        try:
            parsed_fields = json.loads(custom_fields)
            if isinstance(parsed_fields, list):
                db.custom_fields = [
                    {"name": f.get("name") or f.get("label", ""), "value": f.get("value", "")}
                    for f in parsed_fields
                ]
        except (json.JSONDecodeError, TypeError):
            pass
        try:
            parsed_tags = json.loads(profile_hashtags)
            if isinstance(parsed_tags, list):
                db.profile_hashtags = parsed_tags
        except (json.JSONDecodeError, TypeError):
            pass
        s.commit()
    _cleanup_avatars()
    spawn(_broadcast_update_actor, user)
    return {"ok": True}
