"""Mastodon timeline endpoints (/api/v1/timelines*, /api/v1/tags*)."""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import String, and_, cast, or_
from sqlalchemy.orm import Session as SASession

from app.config.settings import BASE_URL
from app.core.feed.aggregator import REBLOG_FALLOFF, _apply_boost_falloff
from app.core.lists import get_list_boost_hidden_ids, get_list_member_ids, get_owned_list
from app.db.database import get_db
from app.models import Bookmark, Boost, Follow, Like, Post, Tag, TagFollow, User
from app.routes.api.interactions._common import _json_array_has_user
from app.routes.mastodon_api._common import (
    STAR_REACTION,
    MastodonAPIError,
    _boost_status_json,
    _build_status_maps,
    _maybe_bearer,
    _require_bearer,
    _status_json,
)
from app.utils.filter import _load_user_filters, _timeline_filter

router = APIRouter()


def _load_posts_by_id(db: SASession, ids) -> dict:
    """배치로 id 목록의 Post를 로드해 루프 내 개별 쿼리(N+1)를 제거한다."""
    ids = list({i for i in ids if i})
    if not ids:
        return {}
    return {p.id: p for p in db.query(Post).filter(Post.id.in_(ids)).all()}


# ---------------------------------------------------------------------------
# GET /api/v1/timelines/home
# ---------------------------------------------------------------------------
@router.get("/v1/timelines/home")
def home_timeline(
    request: Request,
    db: SASession = Depends(get_db),
    max_id: str | None = None,
    since_id: str | None = None,
    min_id: str | None = None,
    limit: int = Query(default=20, le=100),
):
    user = _require_bearer(request, db)

    following_ids = [f.following_id for f in db.query(Follow.following_id).filter(
        Follow.follower_id == user.id, Follow.accepted == True
    ).all()]
    following_ids.append(user.id)
    followed_tag_ids = [
        row[0] for row in db.query(TagFollow.tag_id).filter_by(
            user_id=user.id, target_type="post"
        ).all()
    ]

    conditions = [
        # 팔로우 대상이 쓴 공개/비공개 글
        and_(
            Post.author_id.in_(following_ids),
            Post.visibility.in_(["public", "home", "followers"]),
        ),
        # DM(direct)은 본인이 멘션된 글만 홈 타임라인에 노출 (작성자와 무관)
        and_(
            Post.visibility == "mention",
            _json_array_has_user(Post.mentioned_user_ids, user.id),
        ),
    ]
    if followed_tag_ids:
        # 팔로우한 해시태그가 달린 공개 글은 작성자 팔로우 여부와 무관하게 노출.
        conditions.append(and_(
            Post.visibility == "public",
            Post.tag_list.any(Tag.id.in_(followed_tag_ids)),
        ))

    q = db.query(Post).filter(
        Post.is_deleted == False,
        or_(*conditions),
    )

    if max_id:
        q = q.filter(Post.id < int(max_id))
    if since_id:
        q = q.filter(Post.id > int(since_id))
    if min_id:
        q = q.filter(Post.id > int(min_id))

    posts = q.order_by(Post.id.desc()).limit(limit + REBLOG_FALLOFF + 20).all()

    filter_ctx = _load_user_filters(db, user)
    posts = _timeline_filter(
        posts, db, user, "home", following_ids, filter_ctx,
        followed_tag_ids=set(followed_tag_ids),
    )
    posts = _apply_boost_falloff(posts)[:limit]

    _liked_ids = {r[0] for r in db.query(Like.post_id).filter(
        Like.user_id == user.id,
        or_(Like.reaction == STAR_REACTION, Like.reaction.is_(None)),
        Like.post_id.in_([p.id for p in posts])
    ).all()} if posts else set()
    _boosted_ids = {r[0] for r in db.query(Boost.post_id).filter(
        Boost.user_id == user.id, Boost.post_id.in_([p.id for p in posts])
    ).all()} if posts else set()
    _bookmarked_ids = {r[0] for r in db.query(Bookmark.post_id).filter(
        Bookmark.user_id == user.id, Bookmark.post_id.in_([p.id for p in posts])
    ).all()} if posts else set()

    following_set = set(following_ids)
    followed_tag_id_set = set(followed_tag_ids)

    _original_map = _load_posts_by_id(db, [p.boost_of_id for p in posts])
    _parent_map = _load_posts_by_id(db, [p.in_reply_to_id for p in posts])

    maps = _build_status_maps(posts, db, user)
    result = []
    for p in posts:
        if p.boost_of_id:
            original = _original_map.get(p.boost_of_id)
            if original and not original.is_deleted:
                # Reply filtering for boosted replies
                if original.in_reply_to_id and original.author_id != user.id:
                    parent = _parent_map.get(original.in_reply_to_id)
                    if parent and parent.author_id not in following_set and parent.author_id != user.id:
                        continue
                s = _boost_status_json(p, original, db, viewer=user,
                                       _boosted_ids=_boosted_ids, _liked_ids=_liked_ids,
                                       _bookmarked_ids=_bookmarked_ids, **maps)
                if s:
                    result.append(s)
        else:
            # Reply filtering: drop replies to posts by non-followed, non-self users
            # (but always keep own posts and DMs the viewer is part of, and public
            # replies carrying a followed hashtag).
            has_followed_tag = (
                p.visibility == "public"
                and any(t.id in followed_tag_id_set for t in (p.tag_list or []))
            )
            if (p.in_reply_to_id and p.author_id != user.id
                    and p.visibility != "mention" and not has_followed_tag):
                parent = _parent_map.get(p.in_reply_to_id)
                if parent and parent.author_id not in following_set and parent.author_id != user.id:
                    continue
            s = _status_json(p, db, viewer=user, _boosted_ids=_boosted_ids,
                             _liked_ids=_liked_ids, _bookmarked_ids=_bookmarked_ids, **maps)
            if s:
                result.append(s)
    return result


# ---------------------------------------------------------------------------
# GET /api/v1/timelines/list/:list_id
# ---------------------------------------------------------------------------
@router.get("/v1/timelines/list/{list_id}")
def list_timeline(
    list_id: str,
    request: Request,
    db: SASession = Depends(get_db),
    max_id: str | None = None,
    since_id: str | None = None,
    min_id: str | None = None,
    limit: int = Query(default=20, le=100),
):
    user = _require_bearer(request, db)
    try:
        list_id_int = int(list_id)
    except (TypeError, ValueError):
        raise MastodonAPIError(status_code=404, detail="Record not found") from None

    lst = get_owned_list(db, user, list_id_int)
    member_ids = get_list_member_ids(db, lst.id)
    if not member_ids:
        return []
    hidden_boost_ids = get_list_boost_hidden_ids(db, lst.id)

    # 리스트 멤버의 글만. followers 공개 글은 _timeline_filter의 _can_view가
    # 팔로우 관계를 확인해 걸러준다(팔로우하지 않은 멤버의 비공개 글 차단).
    visible_author_ids = member_ids | {user.id}
    q = db.query(Post).filter(
        Post.author_id.in_(member_ids),
        Post.is_deleted == False,
        Post.visibility.in_(["public", "home", "followers"]),
        or_(
            Post.parent == None,
            Post.parent.has(Post.author_id.in_(visible_author_ids)),
        ),
    )
    if hidden_boost_ids:
        # 멤버별 "부스트 보이기" 설정을 끈 경우 그 멤버의 부스트 포인터를 제외.
        q = q.filter(or_(Post.boost_of_id == None, ~Post.author_id.in_(hidden_boost_ids)))

    if max_id:
        q = q.filter(Post.id < int(max_id))
    if since_id:
        q = q.filter(Post.id > int(since_id))
    if min_id:
        q = q.filter(Post.id > int(min_id))

    posts = q.order_by(Post.id.desc()).limit(limit + REBLOG_FALLOFF + 20).all()

    filter_ctx = _load_user_filters(db, user)
    filter_ctx["boost_hidden_ids"] = set(filter_ctx["boost_hidden_ids"]) | hidden_boost_ids
    posts = _timeline_filter(
        posts, db, user, "list", member_ids, filter_ctx,
    )
    posts = _apply_boost_falloff(posts)[:limit]

    post_ids = [p.id for p in posts]
    _liked_ids = {r[0] for r in db.query(Like.post_id).filter(
        Like.user_id == user.id,
        or_(Like.reaction == STAR_REACTION, Like.reaction.is_(None)),
        Like.post_id.in_(post_ids)
    ).all()} if post_ids else set()
    _boosted_ids = {r[0] for r in db.query(Boost.post_id).filter(
        Boost.user_id == user.id, Boost.post_id.in_(post_ids)
    ).all()} if post_ids else set()
    _bookmarked_ids = {r[0] for r in db.query(Bookmark.post_id).filter(
        Bookmark.user_id == user.id, Bookmark.post_id.in_(post_ids)
    ).all()} if post_ids else set()

    _original_map = _load_posts_by_id(db, [p.boost_of_id for p in posts])
    maps = _build_status_maps(posts, db, user)
    result = []
    for p in posts:
        if p.boost_of_id:
            original = _original_map.get(p.boost_of_id)
            if original and not original.is_deleted:
                s = _boost_status_json(p, original, db, viewer=user,
                                       _boosted_ids=_boosted_ids, _liked_ids=_liked_ids,
                                       _bookmarked_ids=_bookmarked_ids, **maps)
                if s:
                    result.append(s)
        else:
            s = _status_json(p, db, viewer=user, _boosted_ids=_boosted_ids,
                             _liked_ids=_liked_ids, _bookmarked_ids=_bookmarked_ids, **maps)
            if s:
                result.append(s)
    return result


# ---------------------------------------------------------------------------
# GET /api/v1/timelines/public
# ---------------------------------------------------------------------------
@router.get("/v1/timelines/public")
def public_timeline(
    request: Request,
    db: SASession = Depends(get_db),
    local: bool = False,
    remote: bool = False,
    only_media: bool = False,
    max_id: str | None = None,
    since_id: str | None = None,
    min_id: str | None = None,
    limit: int = Query(default=20, le=100),
):
    viewer = _maybe_bearer(request, db)

    q = db.query(Post).filter(
        Post.visibility == "public",
        Post.is_deleted == False,
        Post.boost_of_id.is_(None),
    )

    if local:
        q = q.join(Post.author).filter(User.is_remote == False)
    if remote:
        q = q.join(Post.author).filter(User.is_remote == True)
    if only_media:
        q = q.filter(
            Post.media_attachments != None,
            cast(Post.media_attachments, String) != "[]",
            cast(Post.media_attachments, String) != "null",
        )

    if max_id:
        q = q.filter(Post.id < int(max_id))
    if since_id:
        q = q.filter(Post.id > int(since_id))
    if min_id:
        q = q.filter(Post.id > int(min_id))

    posts = q.order_by(Post.id.desc()).limit(limit).all()

    if viewer:
        filter_ctx = _load_user_filters(db, viewer)
        posts = _timeline_filter(posts, db, viewer, "local" if local else "federated", [], filter_ctx)

    _liked_ids = set()
    _boosted_ids = set()
    _bookmarked_ids = set()
    if viewer:
        post_ids = [p.id for p in posts]
        _liked_ids = {r[0] for r in db.query(Like.post_id).filter(
            Like.user_id == viewer.id,
            or_(Like.reaction == STAR_REACTION, Like.reaction.is_(None)),
            Like.post_id.in_(post_ids)
        ).all()} if post_ids else set()
        _boosted_ids = {r[0] for r in db.query(Boost.post_id).filter(
            Boost.user_id == viewer.id, Boost.post_id.in_(post_ids)
        ).all()} if post_ids else set()
        _bookmarked_ids = {r[0] for r in db.query(Bookmark.post_id).filter(
            Bookmark.user_id == viewer.id, Bookmark.post_id.in_(post_ids)
        ).all()} if post_ids else set()

    _original_map = _load_posts_by_id(db, [p.boost_of_id for p in posts])

    maps = _build_status_maps(posts, db, viewer)
    result = []
    for p in posts:
        if p.boost_of_id:
            original = _original_map.get(p.boost_of_id)
            if original and not original.is_deleted:
                s = _boost_status_json(p, original, db, viewer=viewer,
                                       _boosted_ids=_boosted_ids, _liked_ids=_liked_ids,
                                       _bookmarked_ids=_bookmarked_ids, **maps)
                if s:
                    result.append(s)
        else:
            s = _status_json(p, db, viewer=viewer, _boosted_ids=_boosted_ids,
                             _liked_ids=_liked_ids, _bookmarked_ids=_bookmarked_ids, **maps)
            if s:
                result.append(s)
    return result


# ---------------------------------------------------------------------------
# GET /api/v1/timelines/tag/:tag
# ---------------------------------------------------------------------------
@router.get("/v1/timelines/tag/{tag}")
def hashtag_timeline(
    tag: str,
    request: Request,
    db: SASession = Depends(get_db),
    local: bool = False,
    remote: bool = False,
    only_media: bool = False,
    any_: list[str] = Query(default=[], alias="any"),
    all_: list[str] = Query(default=[], alias="all"),
    none_: list[str] = Query(default=[], alias="none"),
    max_id: str | None = None,
    since_id: str | None = None,
    min_id: str | None = None,
    limit: int = Query(default=20, le=100),
):
    viewer = _maybe_bearer(request, db)
    tag_obj = db.query(Tag).filter(Tag.name == tag.lower()).first()
    if not tag_obj:
        raise MastodonAPIError(status_code=404, detail="Record not found")

    q = db.query(Post).filter(
        Post.tag_list.any(Tag.id == tag_obj.id),
        Post.visibility.in_(["public", "home"]),
        Post.is_deleted == False,
        Post.boost_of_id.is_(None),
    )

    if local:
        q = q.join(Post.author).filter(User.is_remote == False)
    if remote:
        q = q.join(Post.author).filter(User.is_remote == True)

    if max_id:
        q = q.filter(Post.id < int(max_id))
    if since_id:
        q = q.filter(Post.id > int(since_id))
    if min_id:
        q = q.filter(Post.id > int(min_id))

    posts = q.order_by(Post.id.desc()).limit(limit).all()

    if viewer:
        filter_ctx = _load_user_filters(db, viewer)
        posts = _timeline_filter(posts, db, viewer, "federated", [], filter_ctx)

    _liked_ids = set()
    _boosted_ids = set()
    _bookmarked_ids = set()
    if viewer:
        post_ids = [p.id for p in posts]
        if post_ids:
            _liked_ids = {r[0] for r in db.query(Like.post_id).filter(
                Like.user_id == viewer.id,
                or_(Like.reaction == STAR_REACTION, Like.reaction.is_(None)),
                Like.post_id.in_(post_ids)
            ).all()}
            _boosted_ids = {r[0] for r in db.query(Boost.post_id).filter(
                Boost.user_id == viewer.id, Boost.post_id.in_(post_ids)
            ).all()}
            _bookmarked_ids = {r[0] for r in db.query(Bookmark.post_id).filter(
                Bookmark.user_id == viewer.id, Bookmark.post_id.in_(post_ids)
            ).all()}

    maps = _build_status_maps(posts, db, viewer)
    result = []
    for p in posts:
        s = _status_json(p, db, viewer=viewer, _boosted_ids=_boosted_ids,
                         _liked_ids=_liked_ids, _bookmarked_ids=_bookmarked_ids, **maps)
        if s:
            result.append(s)
    return result


# ---------------------------------------------------------------------------
# GET /api/v1/tags/:tag
# ---------------------------------------------------------------------------
@router.get("/v1/tags/{tag}")
def get_tag(tag: str, request: Request, db: SASession = Depends(get_db)):
    viewer = _maybe_bearer(request, db)
    tag_obj = db.query(Tag).filter(Tag.name == tag.lower()).first()
    if not tag_obj:
        raise MastodonAPIError(status_code=404, detail="Record not found")
    following = bool(
        viewer and db.query(TagFollow.id).filter_by(
            user_id=viewer.id, tag_id=tag_obj.id, target_type="post"
        ).first()
    )
    return _tag_entity(tag_obj, following)


def _tag_entity(tag_obj: Tag, following: bool) -> dict:
    name = tag_obj.display_name or tag_obj.name
    return {
        "name": name,
        "url": f"{BASE_URL}/tags/{name}",
        "following": following,
        "history": [],
    }


# ---------------------------------------------------------------------------
# POST /api/v1/tags/:tag/follow
# ---------------------------------------------------------------------------
@router.post("/v1/tags/{tag}/follow")
def follow_tag(tag: str, request: Request, db: SASession = Depends(get_db)):
    viewer = _require_bearer(request, db)
    tag_obj = db.query(Tag).filter(Tag.name == tag.lower()).first()
    if not tag_obj:
        tag_obj = Tag(name=tag.lower(), display_name=tag.lstrip("#") or tag.lower())
        db.add(tag_obj)
        db.flush()
    existing = db.query(TagFollow).filter_by(
        user_id=viewer.id, tag_id=tag_obj.id, target_type="post"
    ).first()
    if not existing:
        db.add(TagFollow(
            user_id=viewer.id, tag_id=tag_obj.id, target_type="post"
        ))
        db.commit()
    return _tag_entity(tag_obj, True)


# ---------------------------------------------------------------------------
# POST /api/v1/tags/:tag/unfollow
# ---------------------------------------------------------------------------
@router.post("/v1/tags/{tag}/unfollow")
def unfollow_tag(tag: str, request: Request, db: SASession = Depends(get_db)):
    viewer = _require_bearer(request, db)
    tag_obj = db.query(Tag).filter(Tag.name == tag.lower()).first()
    if not tag_obj:
        raise MastodonAPIError(status_code=404, detail="Record not found")
    db.query(TagFollow).filter_by(
        user_id=viewer.id, tag_id=tag_obj.id, target_type="post"
    ).delete()
    db.commit()
    return _tag_entity(tag_obj, False)
