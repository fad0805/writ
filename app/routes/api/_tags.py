"""Hashtag follow endpoints and tag pages."""
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import desc
from sqlalchemy.orm import Session, selectinload

from app.core.auth import get_current_user, require_active_auth, require_auth
from app.db.database import get_session
from app.models import Bookmark, Boost, Like, Post, Tag, TagFollow, User
from app.serializers import _load_counts_batch, _post_json
from app.utils.filter import _load_user_filters, _timeline_filter
from app.utils.reactions import build_reactions_map

tags_router = APIRouter()

TARGET_TYPES = ("post", "series")


def _normalize_tag_name(tag: str) -> str:
    return (tag or "").strip().lstrip("#").lower()


def _tag_json(tag: Tag, following: bool = False) -> dict:
    display = tag.display_name or tag.name
    return {
        "id": tag.id or 0,
        "name": display,
        "name_raw": tag.name,
        "url": f"/tags/{display}",
        "following": following,
    }


def _find_tag(s: Session, tag: str) -> Tag | None:
    name = _normalize_tag_name(tag)
    if not name:
        raise HTTPException(status_code=404, detail="Tag not found")
    return s.query(Tag).filter_by(name=name).first()


def _stub_tag(tag: str) -> Tag:
    """아직 글이 없는 해시태그를 DB에 만들지 않고 표현하기 위한 임시 객체."""
    name = _normalize_tag_name(tag)
    if not name:
        raise HTTPException(status_code=404, detail="Tag not found")
    display = (tag or "").strip().lstrip("#") or name
    return Tag(name=name, display_name=display)


def _get_or_create_tag(s: Session, tag: str) -> Tag:
    tag_obj = _find_tag(s, tag)
    if tag_obj:
        return tag_obj
    tag_obj = _stub_tag(tag)
    s.add(tag_obj)
    s.flush()
    return tag_obj


def _get_tag(s: Session, tag: str) -> Tag:
    tag_obj = _find_tag(s, tag)
    if not tag_obj:
        raise HTTPException(status_code=404, detail="Tag not found")
    return tag_obj


def _serialize_posts(s: Session, posts: list[Post], user) -> list[dict]:
    if not posts:
        return []
    post_ids = {p.id for p in posts}
    liked_ids: set[int] = set()
    boosted_ids: set[int] = set()
    bookmarked_ids: set[int] = set()
    my_reaction_map: dict[int, str] = {}
    if user:
        liked_ids = {
            row[0] for row in s.query(Like.post_id).filter(
                Like.user_id == user.id, Like.post_id.in_(post_ids)
            ).all()
        }
        boosted_ids = {
            row[0] for row in s.query(Boost.post_id).filter(
                Boost.user_id == user.id, Boost.post_id.in_(post_ids)
            ).all()
        }
        bookmarked_ids = {
            row[0] for row in s.query(Bookmark.post_id).filter(
                Bookmark.user_id == user.id, Bookmark.post_id.in_(post_ids)
            ).all()
        }
        for post_id, reaction in s.query(Like.post_id, Like.reaction).filter(
            Like.user_id == user.id,
            Like.post_id.in_(post_ids),
            Like.reaction.isnot(None),
        ).all():
            my_reaction_map[post_id] = reaction

    mentioned_users_map: dict[int, list[str]] = {}
    all_mentioned_ids = {
        mid for p in posts for mid in (p.mentioned_user_ids or [])
    }
    if all_mentioned_ids:
        handles: dict[int, str] = {}
        for mentioned in s.query(User).filter(User.id.in_(all_mentioned_ids)).all():
            if mentioned.is_remote and mentioned.remote_url:
                display = mentioned.username.split("@")[0]
                domain = urlparse(mentioned.remote_url).hostname or ""
                handles[mentioned.id] = f"{display}@{domain}"
            else:
                handles[mentioned.id] = mentioned.username
        for post in posts:
            mentioned_users_map[post.id] = [
                handles[mid] for mid in (post.mentioned_user_ids or []) if mid in handles
            ]

    reactions_map = build_reactions_map(s, post_ids)
    counts_map = _load_counts_batch(s, post_ids)
    return [
        _post_json(
            p, s, user,
            _liked_ids=liked_ids,
            _boosted_ids=boosted_ids,
            _bookmarked_ids=bookmarked_ids,
            _my_reaction_map=my_reaction_map,
            _reactions_map=reactions_map,
            _mentioned_users_map=mentioned_users_map,
            _counts_map=counts_map,
        )
        for p in posts
    ]


@tags_router.get("/tags/followed")
def api_followed_tags(
    request: Request,
    target_type: str = Query("post"),
):
    user = require_auth(request)
    if target_type not in TARGET_TYPES:
        raise HTTPException(status_code=400, detail="Invalid target type")
    with get_session() as s:
        follows = s.query(TagFollow).options(
            selectinload(TagFollow.tag)
        ).filter_by(
            user_id=user.id, target_type=target_type
        ).order_by(desc(TagFollow.id)).all()
        tags = [_tag_json(f.tag, following=True) for f in follows if f.tag]
        return {"tags": tags}


@tags_router.get("/tags/{tag}")
def api_get_tag(
    request: Request,
    tag: str,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    target_type: str = Query("post"),
    author: str | None = Query(None),
):
    user = get_current_user(request)
    if target_type != "post":
        # 시리즈 태그 팔로우는 후속 작업에서 이 엔드포인트를 확장한다.
        raise HTTPException(status_code=400, detail="Unsupported target type")
    with get_session() as s:
        tag_obj = _find_tag(s, tag)
        if not tag_obj:
            # 아직 게시글이 없는 태그도 페이지에서 팔로우할 수 있도록
            # 404 대신 빈 결과와 임시 태그 정보를 반환한다.
            return {
                "tag": _tag_json(_stub_tag(tag)),
                "is_following": False,
                "posts": [],
                "total": 0,
                "has_more": False,
            }
        is_following = bool(
            user and s.query(TagFollow.id).filter_by(
                user_id=user.id, tag_id=tag_obj.id, target_type="post"
            ).first()
        )

        q = s.query(Post).options(
            selectinload(Post.author), selectinload(Post.parent)
        ).filter(
            Post.tag_list.any(Tag.id == tag_obj.id),
            Post.visibility == "public",
            Post.is_deleted == False,
            Post.boost_of_id.is_(None),
            Post.author.has(User.is_suspended == False),
        )
        author_name = (author or "").strip().lstrip("@")
        if author_name:
            q = q.filter(Post.author.has(User.username == author_name))
        total = q.count()
        raw_posts = q.order_by(desc(Post.created_at), desc(Post.id)) \
            .offset(offset).limit(limit + 1).all()
        has_more = len(raw_posts) > limit
        raw_posts = raw_posts[:limit]

        if user and raw_posts:
            filter_ctx = _load_user_filters(s, user)
            following_ids = []
            raw_posts = _timeline_filter(
                raw_posts, s, user, "federated", following_ids, filter_ctx,
            )

        return {
            "tag": _tag_json(tag_obj, following=is_following),
            "is_following": is_following,
            "posts": _serialize_posts(s, raw_posts, user),
            "total": total,
            "has_more": has_more,
        }


@tags_router.post("/tags/{tag}/follow")
def api_follow_tag(
    request: Request,
    tag: str,
    target_type: str = Query("post"),
):
    user = require_active_auth(request)
    if target_type not in TARGET_TYPES:
        raise HTTPException(status_code=400, detail="Invalid target type")
    with get_session() as s:
        tag_obj = _get_or_create_tag(s, tag)
        existing = s.query(TagFollow).filter_by(
            user_id=user.id, tag_id=tag_obj.id, target_type=target_type,
        ).first()
        if not existing:
            s.add(TagFollow(
                user_id=user.id, tag_id=tag_obj.id, target_type=target_type,
            ))
            s.commit()
        return {"ok": True, "following": True, "tag": _tag_json(tag_obj, following=True)}


@tags_router.post("/tags/{tag}/unfollow")
def api_unfollow_tag(
    request: Request,
    tag: str,
    target_type: str = Query("post"),
):
    user = require_active_auth(request)
    if target_type not in TARGET_TYPES:
        raise HTTPException(status_code=400, detail="Invalid target type")
    with get_session() as s:
        tag_obj = _get_tag(s, tag)
        s.query(TagFollow).filter_by(
            user_id=user.id, tag_id=tag_obj.id, target_type=target_type,
        ).delete()
        s.commit()
        return {"ok": True, "following": False, "tag": _tag_json(tag_obj)}
