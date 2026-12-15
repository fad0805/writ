"""Federation broadcast for newly created posts."""
import logging
import re

from app.core.activitypub import _post_to_inboxes
from app.core.activitypub._outbound import _remote_follower_inboxes
from app.db.database import get_session
from app.db.mention_resolver import resolve_handles_to_ids
from app.models import Follow, Post, User
from app.utils.to_ap_serializer import to_ap_create

logger = logging.getLogger(__name__)


def _broadcast_federation(user_id, post_id, visibility, plain_content=''):
    """새 글을 관련 리모트 inbox로 한 번에 전달한다.

    멘션/팔로워/답글 대상 inbox를 모두 모은 뒤 `_post_to_inboxes`를 한 번만
    호출해 중복 전송과 순차 네트워크 대기를 줄인다.
    """
    with get_session() as ap_s:
        user = ap_s.query(User).filter_by(id=user_id).first()
        post = ap_s.query(Post).filter_by(id=post_id).first()
        if not user or not post:
            logger.warning(f"Broadcast aborted: user_id={user_id} or post_id={post_id} not found")
            return

        create_activity = to_ap_create(post)
        mentioned_ids = list(post.mentioned_user_ids or [])
        mentioned_users = []
        if mentioned_ids:
            mentioned_users = ap_s.query(User).filter(
                User.id.in_(mentioned_ids), User.is_remote == True
            ).all()

        inboxes = set()
        if visibility == "mention":
            for mu in mentioned_users:
                inbox = mu.inbox_url
                if inbox:
                    inboxes.add(inbox)
        else:
            if post.in_reply_to_id and post.parent:
                parent_author = post.parent.author
                if parent_author and parent_author.is_remote:
                    inbox = parent_author.inbox_url
                    if inbox:
                        inboxes.add(inbox)
                elif parent_author and not parent_author.is_remote:
                    pf_follows = ap_s.query(Follow).filter(
                        Follow.following_id == parent_author.id,
                        Follow.follower.has(is_remote=True),
                    ).all()
                    for pf in pf_follows:
                        inbox = pf.follower.shared_inbox_url or pf.follower.inbox_url
                        if inbox:
                            inboxes.add(inbox)

            if mentioned_users:
                follower_ids = {f.following_id for f in ap_s.query(Follow).filter(
                    Follow.following_id == user.id,
                    Follow.follower.has(is_remote=True),
                ).all()} if mentioned_users else set()
                for mu in mentioned_users:
                    if mu.id not in follower_ids:
                        inbox = mu.inbox_url
                        if inbox:
                            inboxes.add(inbox)

    if visibility != "mention":
        # 팔로워 inbox도 같은 전송 배치에 합친다.
        inboxes |= _remote_follower_inboxes(user.id)

        # 본문에 남은 리모트 멘션 핸들도 해석해 inbox에 포함한다.
        # 이미 mentioned_user_ids로 해석된 대상은 DB/캐시 조회로 끝난다.
        remote_handles = set(re.findall(r'@([a-zA-Z0-9_]+@[\w.-]+\.[a-zA-Z]{2,})', plain_content or ""))
        if remote_handles:
            try:
                handle_ids = resolve_handles_to_ids([f"@{h}" for h in remote_handles])
                if handle_ids:
                    with get_session() as s:
                        for ru in s.query(User).filter(
                            User.id.in_(handle_ids), User.is_remote == True
                        ).all():
                            inbox = ru.inbox_url
                            if inbox:
                                inboxes.add(inbox)
            except Exception as e:
                logger.debug("Failed to resolve remote mention handles for federation: %s", e)

    _post_to_inboxes(inboxes, create_activity, user)
