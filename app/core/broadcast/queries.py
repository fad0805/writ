from sqlalchemy.orm import Session

from app.models import Follow, Post, TagFollow, User, UserListMember


def _load_follower_ids(session: Session, author_id: int) -> set[int]:
    return {int(f.follower_id) for f in session.query(Follow).filter_by(
        following_id=author_id, accepted=True
    ).all()}


def _load_author_is_local(session: Session, author_id: int) -> bool:
    author = session.query(User).get(author_id)
    return author.is_remote == False if author else False


def _load_stream_users(session: Session, streams: dict[int, dict]) -> tuple[set[int], dict[int, User]]:
    home_uids = set()
    all_stream_uids = set()

    for info in streams.values():
        uid = info.get("user_id")
        if uid:
            all_stream_uids.add(uid)
            if info.get("tl_type") in ("home", "social"):
                home_uids.add(uid)

    stream_users: dict[int, User] = {}
    if all_stream_uids:
        for u in session.query(User).filter(User.id.in_(all_stream_uids)).all():
            stream_users[int(u.id)] = u

    return home_uids, stream_users


def _load_home_follow_map(session: Session, home_uids: set[int]) -> dict[int, set[int]]:
    home_follows: dict[int, set[int]] = {}
    if home_uids:
        for f in session.query(Follow).filter(
            Follow.follower_id.in_(home_uids),
            Follow.accepted == True
        ).all():
            home_follows.setdefault(int(f.follower_id), set()).add(int(f.following_id))
    return home_follows


def _load_tag_follow_map(session: Session, home_uids: set[int]) -> dict[int, set[int]]:
    """user_id -> 팔로우한 게시글 태그 id 집합."""
    tag_follows: dict[int, set[int]] = {}
    if home_uids:
        for user_id, tag_id in session.query(
            TagFollow.user_id, TagFollow.tag_id
        ).filter(
            TagFollow.user_id.in_(home_uids),
            TagFollow.target_type == "post",
        ).all():
            tag_follows.setdefault(int(user_id), set()).add(int(tag_id))
    return tag_follows


def _load_list_stream_map(session: Session, streams: dict[int, dict]) -> dict[int, dict]:
    """list_id -> {"members": set[int], "hidden_boosts": set[int]}."""
    list_ids = {
        int(info["list_id"])
        for info in streams.values()
        if info.get("tl_type") == "list" and info.get("list_id")
    }
    result: dict[int, dict] = {}
    if not list_ids:
        return result
    rows = session.query(
        UserListMember.list_id,
        UserListMember.member_id,
        UserListMember.show_boosts,
    ).filter(UserListMember.list_id.in_(list_ids)).all()
    for list_id, member_id, show_boosts in rows:
        entry = result.setdefault(int(list_id), {"members": set(), "hidden_boosts": set()})
        member_id_int = int(member_id)
        entry["members"].add(member_id_int)
        if not show_boosts:
            entry["hidden_boosts"].add(member_id_int)
    return result


def _load_post_for_filter(session: Session, post_id: int | None,
                          boost_pointer_id: int | None = None) -> Post | None:
    _db_post = session.query(Post).filter_by(id=post_id).first()
    # Boost pointer: use actual boost pointer Post for author-based filtering (block/mute against booster)
    if boost_pointer_id:
        _bp = session.query(Post).filter_by(id=boost_pointer_id).first()
        if _bp and not _bp.is_deleted:
            _db_post = _bp
    return _db_post
