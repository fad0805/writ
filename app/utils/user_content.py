"""사용자 탈퇴/이전 시 작성 콘텐츠 정리."""

from sqlalchemy.orm import Session

from app.models import (
    Bookmark,
    Boost,
    Episode,
    EpisodeDraft,
    EpisodeView,
    Like,
    Notification,
    Novel,
    Post,
    SeriesFollow,
    SeriesMute,
    SeriesNotice,
    UserList,
    UserListMember,
    Vote,
)


def purge_user_content(session: Session, user_id: int) -> None:
    """사용자가 작성한 게시글과 시리즈를 삭제한다.

    답글이 달린 게시글은 스레드 보존을 위해 소프트 삭제하고, 그 외 글은
    하드 삭제한다. 시리즈는 에피소드/구독/공지/뮤트/조회 기록까지 함께
    정리한다. 호출자가 commit을 담당한다.
    """
    post_ids = [
        pid for (pid,) in session.query(Post.id).filter_by(author_id=user_id).all()
    ]
    if post_ids:
        session.query(Like).filter(Like.post_id.in_(post_ids)).delete(
            synchronize_session=False
        )
        session.query(Boost).filter(Boost.post_id.in_(post_ids)).delete(
            synchronize_session=False
        )
        session.query(Bookmark).filter(Bookmark.post_id.in_(post_ids)).delete(
            synchronize_session=False
        )
        session.query(Vote).filter(Vote.post_id.in_(post_ids)).delete(
            synchronize_session=False
        )
        session.query(Notification).filter(
            Notification.post_id.in_(post_ids)
        ).delete(synchronize_session=False)

        parent_ids = {
            rid
            for (rid,) in session.query(Post.in_reply_to_id)
            .filter(Post.in_reply_to_id.in_(post_ids))
            .all()
            if rid
        }
        for post in session.query(Post).filter_by(author_id=user_id).all():
            if post.id in parent_ids:
                post.content = ""
                post.media_attachments = []
                post.poll_data = None
                post.link_preview = None
                post.is_deleted = True
            else:
                session.delete(post)

    novel_ids = [
        nid for (nid,) in session.query(Novel.id).filter_by(author_id=user_id).all()
    ]
    if novel_ids:
        episode_ids = [
            eid
            for (eid,) in session.query(Episode.id)
            .filter(Episode.novel_id.in_(novel_ids))
            .all()
        ]
        if episode_ids:
            session.query(EpisodeView).filter(
                EpisodeView.episode_id.in_(episode_ids)
            ).delete(synchronize_session=False)
            session.query(Post).filter(Post.episode_id.in_(episode_ids)).update(
                {Post.episode_id: None}, synchronize_session=False
            )
        session.query(Post).filter(Post.novel_id.in_(novel_ids)).update(
            {Post.novel_id: None}, synchronize_session=False
        )
        session.query(EpisodeDraft).filter(
            (EpisodeDraft.user_id == user_id)
            | (EpisodeDraft.novel_id.in_(novel_ids))
        ).delete(synchronize_session=False)
        session.query(Episode).filter(Episode.novel_id.in_(novel_ids)).delete(
            synchronize_session=False
        )
        session.query(SeriesFollow).filter(
            SeriesFollow.novel_id.in_(novel_ids)
        ).delete(synchronize_session=False)
        session.query(SeriesNotice).filter(
            SeriesNotice.novel_id.in_(novel_ids)
        ).delete(synchronize_session=False)
        session.query(SeriesMute).filter(
            SeriesMute.novel_id.in_(novel_ids)
        ).delete(synchronize_session=False)
        session.query(Novel).filter(Novel.id.in_(novel_ids)).delete(
            synchronize_session=False
        )

    # 비공개 리스트: 소유한 리스트와 다른 리스트의 멤버십을 모두 정리한다.
    owned_list_ids = [
        lid for (lid,) in session.query(UserList.id).filter_by(user_id=user_id).all()
    ]
    if owned_list_ids:
        session.query(UserListMember).filter(
            UserListMember.list_id.in_(owned_list_ids)
        ).delete(synchronize_session=False)
        session.query(UserList).filter(UserList.id.in_(owned_list_ids)).delete(
            synchronize_session=False
        )
    session.query(UserListMember).filter(
        UserListMember.member_id == user_id
    ).delete(synchronize_session=False)
