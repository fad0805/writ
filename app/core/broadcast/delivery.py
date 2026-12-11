import logging

from app.core.broadcast.filter import _should_deliver_fast
from app.core.broadcast.prepare import (
    _quote_payload_for_viewer,
    _resolve_parent_author,
    _sanitize_post_payload,
)
from app.core.broadcast.queries import (
    _load_author_is_local,
    _load_follower_ids,
    _load_home_follow_map,
    _load_list_stream_map,
    _load_post_for_filter,
    _load_stream_users,
    _load_tag_follow_map,
)
from app.core.timeline_stream import _enqueue, _streams
from app.db.database import get_session
from app.models import Post
from app.utils.filter import _load_user_filters, should_deliver_post

logger = logging.getLogger(__name__)


def broadcast_post(
        post_json: dict,
        post_author_id: int,
        post_visibility: str,
        mentioned_ids = None):

    if post_visibility in ("unlisted",):
        post_visibility = "home"

    if post_visibility not in (
        "public", "home", "followers", "mention") or not _streams:
        return

    try:
        payload, mentioned_ids, parent_author_id, reply_ctx = _sanitize_post_payload(post_json)

        with get_session() as s:
            if parent_author_id is None:
                parent_author_id = _resolve_parent_author(
                    post_json, post_json.get("id"), reply_ctx, s)

            follower_ids = _load_follower_ids(s, post_author_id)
            author_is_local = _load_author_is_local(s, post_author_id)
            home_uids, stream_users = _load_stream_users(s, _streams)
            home_follows = _load_home_follow_map(s, home_uids)
            tag_follows = _load_tag_follow_map(s, home_uids)
            list_streams = _load_list_stream_map(s, _streams)
            _db_post = _load_post_for_filter(
                s, post_json.get("id"), post_json.get("_boost_pointer_id"))
            _post_tag_ids = {
                int(t.id) for t in (getattr(_db_post, "tag_list", None) or [])
                if t is not None and t.id is not None
            } if _db_post and not _db_post.boost_of_id else set()

            # 부스트 원본은 1회만 로드해 뷰어별 개별 쿼리를 없앤다
            _boost_originals = {}
            if _db_post and _db_post.boost_of_id:
                _orig = s.query(Post).filter_by(id=_db_post.boost_of_id).first()
                if _orig:
                    _boost_originals[_orig.id] = _orig

            # 인용 대상 작성자ID. 스트림 페이로드는 한 번만 직렬화되므로
            # 시청자별 차단/뮤트 여부는 전달 직전에 다시 계산한다.
            _quote_post_id = None
            _quote_author_id = None
            if post_json.get("type") != "update":
                _quote_of_id = post_json.get("quote_of_id") or (
                    _db_post.quote_of_id if _db_post else None)
                _quote_of_ap_id = post_json.get("quote_of_ap_id") or (
                    (_db_post.quote_of_ap_id if _db_post else "") or "")
                _quoted = None
                if _quote_of_id:
                    _quoted = s.query(Post).filter_by(id=_quote_of_id).first()
                elif _quote_of_ap_id:
                    _quoted = s.query(Post).filter_by(ap_id=_quote_of_ap_id).first()
                if _quoted is not None and not _quoted.is_deleted:
                    _quote_post_id = int(_quoted.id)
                    _quote_author_id = int(_quoted.author_id)

            _filter_cache: dict[int, dict | None] = {}

            for _, info in list(_streams.items()):
                uid = info["user_id"]
                tl = info["tl_type"]
                followed_tag_ids = tag_follows.get(uid, set())
                if tl == "list":
                    list_data = list_streams.get(int(info.get("list_id") or 0))
                    member_ids = list_data["members"] if list_data else set()
                    if post_author_id not in member_ids:
                        continue
                    if not _db_post:
                        continue
                    if uid not in _filter_cache:
                        _ctx = _load_user_filters(s, stream_users.get(uid))
                        if _ctx is not None and _boost_originals:
                            _ctx = dict(_ctx, boost_originals=_boost_originals)
                        _filter_cache[uid] = _ctx
                    base_ctx = _filter_cache[uid]
                    list_ctx = dict(base_ctx) if base_ctx is not None else None
                    if list_ctx is not None:
                        list_ctx["boost_hidden_ids"] = (
                            set(list_ctx.get("boost_hidden_ids", ()))
                            | list_data["hidden_boosts"]
                        )
                    if not should_deliver_post(
                        _db_post, s, stream_users.get(uid), "list",
                        member_ids, list_ctx,
                    ):
                        continue
                elif post_json.get("type") != "update" and not _should_deliver_fast(uid, tl, post_author_id, post_visibility, follower_ids, author_is_local, mentioned_ids):
                    # 팔로우한 해시태그가 달린 공개 글은 작성자를 팔로우하지
                    # 않아도 홈/소셜 스트림으로 전달한다.
                    if not (
                        tl in ("home", "social")
                        and post_visibility == "public"
                        and _post_tag_ids
                        and followed_tag_ids
                        and (_post_tag_ids & followed_tag_ids)
                    ):
                        continue

                # Home/social: use unified filter (mention, reply, mute/block, keyword)
                if tl in ("home", "social") and post_visibility != "mention":
                    if uid not in _filter_cache:
                        _ctx = _load_user_filters(s, stream_users.get(uid))
                        if _ctx is not None and _boost_originals:
                            _ctx = dict(_ctx, boost_originals=_boost_originals)
                        _filter_cache[uid] = _ctx
                    viewer = stream_users.get(uid)
                    following_set = home_follows.get(uid, set()) | {uid}
                    if _db_post and not should_deliver_post(
                        _db_post, s, viewer, tl, following_set,
                        _filter_cache[uid], followed_tag_ids=followed_tag_ids,
                    ):
                        continue

                viewer_payload = payload
                if _quote_author_id is not None:
                    if uid not in _filter_cache:
                        _filter_cache[uid] = _load_user_filters(s, stream_users.get(uid))
                    ctx = _filter_cache[uid]
                    quote_hidden = bool(
                        ctx
                        and uid != _quote_author_id
                        and _quote_author_id in ctx.get("hidden_ids", ())
                    )
                    viewer_payload = _quote_payload_for_viewer(
                        post_json, payload, quote_hidden, _quote_post_id)
                _enqueue(info["queue"], viewer_payload)

    except Exception as e:
        logger.error(f"BROADCAST_POST ERROR: {e}", exc_info=True)


def _broadcast_timeline(post_json, author_id, visibility):
    try:
        broadcast_post(post_json, author_id, visibility)
    except Exception as e:
        logger.error("Failed to broadcast timeline: %s", e, exc_info=True)
