import json
import re
import time
from typing import Any

from sqlalchemy.orm import Session

from app.core.visibility import _can_view
from app.models import Follow, KeywordMute, Post, SeriesMute, UserBlock, UserMute

# 유저별 필터 데이터 TTL 캐시. 브로드캐스트/타임라인마다 반복되는 5회의 쿼리를 줄인다.
# 호출자(_timeline_filter 등)가 반환 dict를 변형하므로 항상 복사본을 돌려준다.
_filters_cache: dict[int, tuple[float, dict]] = {}
_FILTERS_CACHE_TTL = 30.0
_FILTERS_CACHE_MAX = 8192


def _copy_filter_ctx(ctx: dict) -> dict:
    return {
        "hidden_ids": set(ctx["hidden_ids"]),
        "blocked_user_ids": set(ctx["blocked_user_ids"]),
        "muted_series_ids": set(ctx["muted_series_ids"]),
        "parsed_kw": list(ctx["parsed_kw"]),
        "boost_hidden_ids": set(ctx["boost_hidden_ids"]),
    }


def _load_user_filters(session: Session, user):
    """Load and cache all user-level filter data (mutes, blocks, keywords).
    Returns a dict that can be reused across multiple should_deliver_post() calls."""
    if not user:
        return None
    now = time.monotonic()
    cached = _filters_cache.get(user.id)
    if cached is not None and cached[0] > now:
        return _copy_filter_ctx(cached[1])
    muted_user_ids = {row[0] for row in session.query(UserMute.target_user_id).filter_by(user_id=user.id).all()}
    blocked_ids = {row[0] for row in session.query(UserBlock.target_user_id).filter_by(user_id=user.id).all()}
    blocked_by_ids = {row[0] for row in session.query(UserBlock.user_id).filter_by(target_user_id=user.id).all()}
    muted_series_ids = {row[0] for row in session.query(SeriesMute.novel_id).filter_by(user_id=user.id).all()}
    hidden_ids = muted_user_ids | blocked_ids | blocked_by_ids
    boost_hidden_ids = {
        row[0] for row in session.query(Follow.following_id)
        .filter_by(follower_id=user.id, show_boosts=False).all()
    }
    kw_mutes = session.query(KeywordMute).filter_by(user_id=user.id).all()
    parsed_kw: list[Any] = []
    for kw in kw_mutes:
        if kw.is_regex:
            parsed_kw.append(("regex", kw.keyword, kw.mode, None))
        else:
            try:
                keywords = json.loads(kw.keyword)  # type: ignore[arg-type]
                if isinstance(keywords, str):
                    keywords = [keywords]
            except (json.JSONDecodeError, TypeError):
                keywords = [kw.keyword]
            keywords = [k.strip().lower() for k in keywords if k.strip()]
            parsed_kw.append(("text", None, kw.mode, keywords))
    ctx = {
        "hidden_ids": hidden_ids,
        # 차단/차단당한 사용자만 (뮤트 제외) — 상세 주소 접근 차단 등에 사용
        "blocked_user_ids": blocked_ids | blocked_by_ids,
        "muted_series_ids": muted_series_ids,
        "parsed_kw": parsed_kw,
        "boost_hidden_ids": boost_hidden_ids,
    }
    if len(_filters_cache) >= _FILTERS_CACHE_MAX:
        _filters_cache.clear()
    _filters_cache[user.id] = (now + _FILTERS_CACHE_TTL, ctx)
    return ctx


def _match_keyword_mute(content_lower: str, parsed_kw: list) -> bool:
    """Check if content matches any keyword mute rule."""
    for kw_type, pattern, mode, keywords in parsed_kw:
        if kw_type == "regex":
            try:
                if re.search(pattern, content_lower):
                    return True
            except re.error:
                pass
        else:
            if mode == "and":
                if all(k in content_lower for k in keywords):
                    return True
            else:
                if any(k in content_lower for k in keywords):
                    return True
    return False


def _post_has_followed_tag(post, followed_tag_ids) -> bool:
    if not followed_tag_ids:
        return False
    return any(
        t is not None and t.id in followed_tag_ids
        for t in (post.tag_list or [])
    )


def should_deliver_post(post, session: Session, user, tl_type: str,
                         following_ids: set | list | None = None,
                         filter_ctx: dict | None = None,
                         followed_tag_ids: set | None = None) -> bool:
    """Decide whether a single post should be shown to the given user.

    Args:
        post: Post ORM object (boost pointer if boosted)
        session: DB session
        user: The viewer (User ORM object)
        tl_type: "home", "social", "local", or "federated"
        following_ids: Set of user IDs that `user` follows
        filter_ctx: Pre-loaded filter data from _load_user_filters() (optional)

    Returns True if the post should be delivered, False to hide it.
    """
    if following_ids is None:
        following_ids = []
    if not user:
        return True

    following_set = set(following_ids) if following_ids else set()
    is_self = post.author_id == user.id
    is_boosted = bool(post.boost_of_id)
    has_followed_tag = (
        post.visibility == "public"
        and _post_has_followed_tag(post, followed_tag_ids)
    )

    # 리스트는 팔로우하지 않은 계정도 담을 수 있으므로, followers 공개 글은
    # 실제 팔로우 관계를 _can_view로 확인해 걸러낸다. (부스트 포인터 자체는
    # public이므로 아래 원글 검사에서 별도로 확인한다.)
    if tl_type == "list" and not _can_view(post, user, session):
        return False

    # --- Boost visibility check (boost pointer가 가리키는 원글이 followers-only면 팔로워만 통과) ---
    if post.boost_of_id and tl_type in ("home", "social", "list"):
        if filter_ctx is not None and "boost_originals" in filter_ctx:
            _orig = filter_ctx["boost_originals"].get(post.boost_of_id)
        else:
            _orig = session.query(Post).filter_by(id=post.boost_of_id).first()
        if not _orig or not _can_view(_orig, user, session):
            return False
        if (tl_type in ("home", "social")
                and _orig.visibility == "followers"
                and _orig.author_id not in following_set):
            return False
        # 리스트 답글 정책: 부스트된 원글이 리스트 밖 사용자에게 보내는 답글이면 숨긴다.
        if tl_type == "list" and _orig.in_reply_to_id:
            parent = session.query(Post).filter_by(id=_orig.in_reply_to_id).first()
            parent_author_id = parent.author_id if parent else None
            if parent_author_id is None:
                return False
            if (parent_author_id not in following_set
                    and parent_author_id != user.id
                    and _orig.author_id != user.id):
                return False

    # --- 부스트 숨김 (per-follow show_boosts=False면 그 유저의 부스트만 제외) ---
    if is_boosted and filter_ctx and post.author_id in filter_ctx.get("boost_hidden_ids", ()):
        return False

    # --- 리스트 답글 정책: 부모가 리스트 멤버이거나 본인일 때만 노출 ---
    if tl_type == "list" and not is_boosted and (post.in_reply_to_id or post.in_reply_to_ap_id):
        if not post.in_reply_to_id:
            return False
        cached_parents = filter_ctx.get("parent_authors", {}) if filter_ctx else {}
        if post.in_reply_to_id in cached_parents:
            parent_author_id = cached_parents[post.in_reply_to_id]
        else:
            parent = session.query(Post).filter_by(id=post.in_reply_to_id).first()
            parent_author_id = parent.author_id if parent else None
        if parent_author_id is None:
            return False
        if parent_author_id not in following_set and parent_author_id != user.id:
            return False

    # --- 1. 블록/뮤트/키워드 (최우선 — 멘션보다 우선) ---
    if filter_ctx:
        if post.author_id in filter_ctx["hidden_ids"]:
            return False
        # 부스트된 글의 원글 작성자도 차단/뮤트 대상이면 숨김
        _boost_orig = None
        if is_boosted and post.boost_of_id:
            if "boost_originals" in filter_ctx:
                _boost_orig = filter_ctx["boost_originals"].get(post.boost_of_id)
            if _boost_orig and _boost_orig.author_id in filter_ctx["hidden_ids"]:
                return False
        if post.novel_id and post.novel_id in filter_ctx["muted_series_ids"]:
            return False
        if _boost_orig and _boost_orig.novel_id and _boost_orig.novel_id in filter_ctx["muted_series_ids"]:
            return False
        if filter_ctx["parsed_kw"]:
            content_lower = (post.content or "").lower()
            if _match_keyword_mute(content_lower, filter_ctx["parsed_kw"]):
                return False
            if _boost_orig:
                orig_content_lower = (_boost_orig.content or "").lower()
                if _match_keyword_mute(orig_content_lower, filter_ctx["parsed_kw"]):
                    return False

    # --- 2. 멘션 체크 (대원칙 1: 나한테 온 멘션은 무조건 통과) ---
    # mentioned_user_ids만 사용 (content 정규식은 텍스트 참조까지 잡아서 너무 넓음)
    is_mentioned_to_me = bool(post.mentioned_user_ids and user.id in post.mentioned_user_ids)
    if is_mentioned_to_me:
        return True

    # --- 2.5. 멘션 공개 글: 본인 글 또는 나에게 온 멘션이 아니면 드롭 ---
    if post.visibility == "mention" and not is_self and not is_mentioned_to_me:
        return False

    # --- 3. home/social 전용 필터 ---
    if tl_type == "home":
        allowed_authors = following_set | {user.id}

        # 작성자가 팔로우 대상이 아니면 드롭. 단, 팔로우한 해시태그가 달린
        # 공개 글은 팔로잉 유저의 글처럼 취급한다.
        # (부스트된 글은 예외 — 단, 팔로워 공개 글은 부스트여도 원작자 팔로우 필수)
        if post.author_id not in allowed_authors and not has_followed_tag:
            if not is_boosted:
                return False
            if post.visibility == "followers":
                return False

    elif tl_type == "social":
        allowed_authors = following_set | {user.id}
        if post.author_id not in allowed_authors and post.visibility != "public":
            return False

    # --- 3. 답글 필터: home/social 공통, 캐시 데이터 기반으로 N+1 없이 검사 ---
    # 팔로우한 태그가 달린 공개 답글은 부모 작성자를 팔로우하지 않아도 노출한다.
    if (tl_type in ("home", "social") and not is_boosted and not has_followed_tag
            and (post.in_reply_to_id or post.in_reply_to_ap_id)):
        # 대원칙 A: DB에 연동된 로컬/원격 부모 ID가 아예 없는 '쌩 원격 답글'은 즉시 드롭
        if not post.in_reply_to_id:
            return False

        # 콘텍스트에서 캐시된 부모 작성자 ID 매핑 가져오기
        cached_parents = filter_ctx.get("parent_authors", {}) if filter_ctx else {}
        if post.in_reply_to_id in cached_parents:
            parent_author_id = cached_parents[post.in_reply_to_id]
        else:
            parent = session.query(Post).filter_by(id=post.in_reply_to_id).first()
            parent_author_id = parent.author_id if parent else None

        # 대원칙 B: 부모 글 작성자를 모르거나, (내가 팔로우하지도 않고 + 나도 아니라면) 드롭
        if parent_author_id is None:
            return False
        if post.author_id != user.id and parent_author_id not in following_set and parent_author_id != user.id:
            return False
    return True


def _timeline_filter(posts, session: Session, user, tl_type, following_ids,
                     filter_ctx: dict | None = None,
                     followed_tag_ids: set | None = None):
    """Filter a batch of posts for timeline display."""
    if not user:
        return posts

    if filter_ctx is None:
        filter_ctx = _load_user_filters(session, user)

    # Pre-load parent authors for reply filtering (batch optimization)
    filter_ctx["parent_authors"] = {}
    if tl_type in ("home", "social", "list"):
        parent_ids = {p.in_reply_to_id for p in posts if p.author_id != user.id and p.in_reply_to_id}
        if parent_ids:
            for pp in session.query(Post).filter(Post.id.in_(parent_ids)).all():
                filter_ctx["parent_authors"][pp.id] = pp.author_id

    # Pre-load boost originals for boost visibility filtering (batch optimization)
    filter_ctx["boost_originals"] = {}
    if tl_type in ("home", "social", "list"):
        boost_ids = {p.boost_of_id for p in posts if p.boost_of_id}
        if boost_ids:
            for _bo in session.query(Post).filter(Post.id.in_(boost_ids)).all():
                filter_ctx["boost_originals"][_bo.id] = _bo

    return [
        p for p in posts
        if should_deliver_post(
            p, session, user, tl_type, following_ids, filter_ctx,
            followed_tag_ids=followed_tag_ids,
        )
    ]
