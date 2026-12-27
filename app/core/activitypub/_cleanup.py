import contextlib
import datetime
import logging
import re

from sqlalchemy import or_

from app.core.activitypub._fetch_http import _fetch_actor_status
from app.db.database import get_session
from app.models import (
    AdminLog,
    AnnouncementRead,
    AnnouncementVote,
    ArchiveJob,
    Bookmark,
    Boost,
    EpisodeDraft,
    EpisodeView,
    Follow,
    KeywordMute,
    Like,
    LoginSession,
    MastodonAccessToken,
    MastodonApp,
    MastodonAuthorizationCode,
    Notification,
    PendingDelivery,
    Post,
    ProcessedActivity,
    ProfileNote,
    PushSubscription,
    RemoteMedia,
    Report,
    SeriesFollow,
    SeriesMute,
    TagFollow,
    User,
    UserBlock,
    UserList,
    UserListMember,
    UserMute,
    Vote,
)
from app.utils.media_refs import delete_media_urls_if_unreferenced, post_media_urls
from app.utils.storage import get_storage

logger = logging.getLogger("writ.activitypub")


def _cleanup_expired_media():
    storage = get_storage()
    try:
        with get_session() as s:
            items = s.query(RemoteMedia).filter(RemoteMedia.expires_at < datetime.datetime.now(datetime.UTC)).all()
            for item in items:
                with contextlib.suppress(Exception):
                    storage.delete(item.local_url)
                s.delete(item)
            s.commit()
    except Exception as e:
        logger.error("Failed to cleanup expired media: %s", e, exc_info=True)


_PROCESSED_ACTIVITY_RETENTION_DAYS = 7
_REMOTE_USER_CLEANUP_DAYS = 30


def _cleanup_remote_data():
    """Clean up expired media and old processed activities only. Remote posts are kept."""
    cutoff = datetime.datetime.now(datetime.UTC)
    candidate_ids: list[int] = []
    try:
        with get_session() as s:
            # Clean old processed activities (dedup tracking)
            pa_cutoff = cutoff - datetime.timedelta(days=_PROCESSED_ACTIVITY_RETENTION_DAYS)
            old_pa = s.query(ProcessedActivity).filter(
                ProcessedActivity.created_at < pa_cutoff
            ).limit(1000).all()
            for pa in old_pa:
                s.delete(pa)
            if old_pa:
                logger.info("Cleaned %d old processed activities", len(old_pa))

            # Clean stale remote users with no relationships (only if they have zero posts)
            user_cutoff = cutoff - datetime.timedelta(days=_REMOTE_USER_CLEANUP_DAYS)
            stale_remotes = s.query(User).filter(
                User.is_remote == True,
                User.created_at < user_cutoff,
            ).all()
            for u in stale_remotes:
                follows = s.query(Follow).filter(
                    (Follow.follower_id == u.id) | (Follow.following_id == u.id)
                ).count()
                posts = s.query(Post).filter_by(author_id=u.id).count()
                if follows == 0 and posts == 0:
                    candidate_ids.append(u.id)
            s.commit()
    except Exception as e:
        logger.error("Failed to cleanup remote data: %s", e, exc_info=True)
        return

    # Report/Like/UserBlock/Notification 등 다른 테이블의 참조까지 정리하는
    # 공통 삭제 경로를 사용한다. 직접 users 행만 지우면 FK 오류가 나고
    # 고아 레코드가 남는다.
    removed = 0
    for user_id in candidate_ids:
        if _purge_remote_user(user_id):
            removed += 1
    if removed:
        logger.info("Cleaned %d stale remote users", removed)


def _rewrite_mentions_for_remote_actor(s, remote_url: str, handle: str, author_id: int) -> None:
    """Turn HTML mention links to a deleted actor into plain @handle text.

    Local posts may still reference the account after its remote tombstone.
    Keeping a dead link would make the post look like it mentions a live actor,
    so replace just that actor's link (not every account on the domain).
    """
    if not remote_url:
        return
    escaped = re.escape(remote_url)
    patterns = (
        re.compile(
            r'<span class="h-card"[^>]*>\s*<a href="' + escaped +
            r'"[^>]*class="u-url mention">@<span>([^<]*)</span></a></span>'
        ),
        re.compile(r'<a href="' + escaped + r'"[^>]*class="(?:u-url )?mention">@([^<]*)</a>'),
    )
    replacement = "@" + handle
    for post in (
        s.query(Post)
        .filter(Post.author_id != author_id, Post.content.contains(remote_url))
        .all()
    ):
        new_content = post.content or ""
        for pattern in patterns:
            new_content = pattern.sub(replacement, new_content)
        if new_content != post.content:
            post.content = new_content


def _purge_remote_user(user_id: int) -> bool:
    """Hard-delete one remote account and every local trace of it.

    Only remote users are eligible: a local account disappearing because its
    actor URL returned 410 would be data loss. Returns True when a row was
    actually removed.
    """
    media_urls: set[str] = set()
    try:
        with get_session() as s:
            user = s.get(User, user_id)
            if not user or not user.is_remote:
                return False

            username = user.username
            remote_url = user.remote_url or ""
            for image in (user.profile_image, user.header_image):
                if image:
                    media_urls.add(image)

            posts = s.query(Post).filter_by(author_id=user_id).all()
            post_ids = [p.id for p in posts]
            for post in posts:
                media_urls.update(post_media_urls(post, s))

            if post_ids:
                # Boost pointer posts written by other users become empty when
                # the original post disappears, so remove them as well.
                boost_ids = [
                    pid for (pid,) in s.query(Post.id).filter(Post.boost_of_id.in_(post_ids)).all()
                ]
                for boost_post in s.query(Post).filter(Post.id.in_(boost_ids)).all():
                    media_urls.update(post_media_urls(boost_post, s))
                delete_post_ids = list(set(post_ids) | set(boost_ids))
            else:
                delete_post_ids = []

            _rewrite_mentions_for_remote_actor(s, remote_url, username, user_id)

            # Interactions authored by this account, plus interactions by other
            # users on its posts, must go before the rows they point at.
            s.query(Like).filter(
                or_(Like.user_id == user_id, Like.post_id.in_(delete_post_ids))
            ).delete(synchronize_session=False)
            s.query(Boost).filter(
                or_(Boost.user_id == user_id, Boost.post_id.in_(delete_post_ids))
            ).delete(synchronize_session=False)
            s.query(Bookmark).filter(
                or_(Bookmark.user_id == user_id, Bookmark.post_id.in_(delete_post_ids))
            ).delete(synchronize_session=False)
            s.query(Vote).filter(
                or_(Vote.user_id == user_id, Vote.post_id.in_(delete_post_ids))
            ).delete(synchronize_session=False)
            s.query(Notification).filter(
                or_(
                    Notification.user_id == user_id,
                    Notification.from_user_id == user_id,
                    Notification.post_id.in_(delete_post_ids),
                )
            ).delete(synchronize_session=False)

            if delete_post_ids:
                # Replies/quote posts by other users survive, but must no longer
                # point at a row that is about to disappear.
                s.query(Post).filter(Post.in_reply_to_id.in_(delete_post_ids)).update(
                    {"in_reply_to_id": None}, synchronize_session=False
                )
                s.query(Post).filter(Post.boost_of_id.in_(delete_post_ids)).update(
                    {"boost_of_id": None}, synchronize_session=False
                )
                s.query(Post).filter(Post.quote_of_id.in_(delete_post_ids)).update(
                    {"quote_of_id": None, "quote_of_ap_id": ""}, synchronize_session=False
                )
                s.query(Report).filter(
                    Report.target_type == "post", Report.target_id.in_(delete_post_ids)
                ).delete(synchronize_session=False)
                for post in s.query(Post).filter(Post.id.in_(delete_post_ids)).all():
                    s.delete(post)

            s.query(Follow).filter(
                or_(Follow.follower_id == user_id, Follow.following_id == user_id)
            ).delete(synchronize_session=False)
            s.query(SeriesFollow).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(SeriesMute).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(TagFollow).filter_by(user_id=user_id).delete(synchronize_session=False)
            owned_list_ids = [
                lid for (lid,) in s.query(UserList.id).filter_by(user_id=user_id).all()
            ]
            if owned_list_ids:
                s.query(UserListMember).filter(
                    UserListMember.list_id.in_(owned_list_ids)
                ).delete(synchronize_session=False)
                s.query(UserList).filter(UserList.id.in_(owned_list_ids)).delete(
                    synchronize_session=False
                )
            s.query(UserListMember).filter_by(member_id=user_id).delete(
                synchronize_session=False
            )
            s.query(KeywordMute).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(EpisodeView).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(EpisodeDraft).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(PushSubscription).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(LoginSession).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(ProfileNote).filter(
                or_(ProfileNote.user_id == user_id, ProfileNote.target_user_id == user_id)
            ).delete(synchronize_session=False)
            s.query(UserMute).filter(
                or_(UserMute.user_id == user_id, UserMute.target_user_id == user_id)
            ).delete(synchronize_session=False)
            s.query(UserBlock).filter(
                or_(UserBlock.user_id == user_id, UserBlock.target_user_id == user_id)
            ).delete(synchronize_session=False)
            s.query(AnnouncementRead).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(AnnouncementVote).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(Report).filter_by(reporter_id=user_id).delete(synchronize_session=False)
            s.query(Report).filter_by(resolved_by_id=user_id).update(
                {"resolved_by_id": None}, synchronize_session=False
            )
            s.query(ArchiveJob).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(PendingDelivery).filter_by(sender_id=user_id).delete(synchronize_session=False)
            s.query(MastodonAuthorizationCode).filter_by(user_id=user_id).delete(synchronize_session=False)
            s.query(MastodonAccessToken).filter_by(user_id=user_id).update(
                {"user_id": None}, synchronize_session=False
            )
            s.query(MastodonApp).filter_by(user_id=user_id).update(
                {"user_id": None}, synchronize_session=False
            )
            s.query(AdminLog).filter_by(user_id=user_id).update(
                {"user_id": None}, synchronize_session=False
            )

            s.delete(user)
            s.commit()
    except Exception:
        logger.error("Failed to purge remote user %s", user_id, exc_info=True)
        return False

    if media_urls:
        try:
            with get_session() as s:
                delete_media_urls_if_unreferenced(s, media_urls)
        except Exception:
            logger.warning("Failed to clean media for purged remote user %s", user_id, exc_info=True)
    return True


def _purge_gone_remote_actor(user_id: int, remote_url: str | None = None, sign_as=None) -> bool:
    """Probe an actor URL and purge its local account only on HTTP 410 Gone."""
    if not remote_url:
        with get_session() as s:
            user = s.get(User, user_id)
            if not user or not user.is_remote:
                return False
            remote_url = user.remote_url or ""
    if not remote_url or _fetch_actor_status(remote_url, sign_as=sign_as) != 410:
        return False
    return _purge_remote_user(user_id)
