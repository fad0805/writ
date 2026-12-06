"""탈퇴/이전 계정 콘텐츠 정리 테스트."""

from app.db.database import get_session
from app.models import Episode, Novel, Post, SeriesFollow
from app.utils.user_content import purge_user_content


def test_purge_user_content_deletes_posts_and_series(make_user, make_post):
    ghost = make_user("ghost")
    post = make_post(ghost, content="<p>ghost post</p>")

    with get_session() as s:
        novel = Novel(
            author_id=ghost.id,
            title="ghost series",
            number="g1",
            visibility="public",
            is_published=True,
        )
        s.add(novel)
        s.commit()
        s.refresh(novel)
        novel_id = novel.id
        episode = Episode(
            novel_id=novel_id,
            episode_number=1,
            title="episode",
            content="body",
        )
        s.add(episode)
        s.add(SeriesFollow(user_id=ghost.id, novel_id=novel_id))
        s.commit()
        s.refresh(episode)
        episode_id = episode.id

    with get_session() as s:
        purge_user_content(s, ghost.id)
        s.commit()

    with get_session() as s:
        assert s.query(Post).filter_by(id=post.id).first() is None
        assert s.query(Novel).filter_by(id=novel_id).first() is None
        assert s.query(Episode).filter_by(id=episode_id).first() is None
        assert s.query(SeriesFollow).filter_by(novel_id=novel_id).first() is None


def test_purge_keeps_replied_post_as_soft_deleted(make_user, make_post):
    ghost = make_user("ghost")
    other = make_user("other")
    parent = make_post(ghost, content="<p>parent</p>")
    reply = make_post(other, content="<p>reply</p>", parent=parent)

    with get_session() as s:
        purge_user_content(s, ghost.id)
        s.commit()

    with get_session() as s:
        kept = s.query(Post).filter_by(id=parent.id).first()
        assert kept is not None
        assert kept.is_deleted is True
        assert kept.content == ""
        assert s.query(Post).filter_by(id=reply.id).first() is not None
