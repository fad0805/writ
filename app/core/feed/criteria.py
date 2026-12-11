"""Timeline criteria and visibility calculation."""
from app.models import Follow, TagFollow, User


def _build_feed_criteria(user, session, tl_type, list_member_ids=None):
    """1. 타임라인 종류에 따른 팔로잉, 로컬, 가시성 조건 생성

    home/social 타임라인에서는 팔로우한 해시태그의 공개 글도 팔로잉 유저의
    글과 동일하게 노출한다. 이때 태그 팔로우는 공개 범위 글에만 적용되므로
    작성자의 비공개 글까지 열리지 않도록 query/filter 단계에서 visibility를
    별도로 확인한다.

    list 타임라인은 호출자가 넘긴 리스트 멤버 ID 집합만 작성자로 허용한다.
    멤버가 팔로우 대상이 아닐 수 있으므로, followers 공개 글은 필터 단계의
    _can_view에서 한 번 더 걸러진다.
    """
    _following_ids = None
    _followed_tag_ids = None
    if user and tl_type == "list":
        member_ids = {int(uid) for uid in (list_member_ids or set())}
        return member_ids, None, member_ids, ["public", "home", "followers"], None
    if user and tl_type in ("home", "social"):
        _following_ids = {
            row[0]
            for row in session.query(Follow.following_id)
            .filter_by(follower_id=user.id, accepted=True)
        }
        _following_ids.add(user.id)
        _followed_tag_ids = {
            row[0]
            for row in session.query(TagFollow.tag_id).filter_by(
                user_id=user.id, target_type="post"
            )
        }

    _local_ids = None
    if tl_type in ("social", "local"):
        _local_ids = {
            row[0]
            for row in session.query(User.id).filter_by(is_remote=False)
        }

    _visible_user_ids = {user.id} if user else set()
    visibility = ['mention', 'followers', 'home', 'public']
    if (tl_type == 'home' and _following_ids) or (tl_type == 'social' and _following_ids):
        _visible_user_ids.update(_following_ids)
    elif tl_type == 'local' and _local_ids:
        _visible_user_ids.update(_local_ids)
        visibility = ['public']
    elif tl_type == 'federated':
        _visible_user_ids = None
        visibility = ['public']

    return _following_ids, _local_ids, _visible_user_ids, visibility, _followed_tag_ids
