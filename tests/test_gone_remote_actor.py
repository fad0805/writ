"""410 Gone 원격 계정 자동 정리 테스트.

주기 워커가 원격 액터를 확인했을 때 **확실한 410 응답에만** 로컬 계정과
그 계정의 글/상호작용을 삭제하는지 고정한다. 404/타임아웃/5xx 같은 일시적
실패로 데이터를 잃지 않는 것이 핵심이다.
"""

import datetime

import pytest

import app.core.activitypub._cleanup as cleanup_mod
from app.core.activitypub._cleanup import (
    _cleanup_remote_data,
    _purge_gone_remote_actor,
    _purge_remote_user,
)
from app.db.database import get_session
from app.models import (
    Bookmark,
    Follow,
    Like,
    Notification,
    Post,
    Report,
    User,
    UserBlock,
    UserList,
    UserListMember,
)


def _make_remote(username="bob@remote.test", remote_url="https://remote.test/users/bob"):
    with get_session() as s:
        user = User(
            username=username,
            display_name="Bob",
            email=f"remote-{username}@remote.placeholder.invalid",
            password_hash="remote_user",
            private_key="remote-private",
            public_key="remote-public",
            is_remote=True,
            remote_url=remote_url,
            inbox_url="https://remote.test/users/bob/inbox",
        )
        s.add(user)
        s.commit()
        s.refresh(user)
        return user


def _counts(user_id, post_id):
    with get_session() as s:
        return {
            "user": s.query(User).filter_by(id=user_id).count(),
            "post": s.query(Post).filter_by(id=post_id).count(),
            "like": s.query(Like).filter_by(post_id=post_id).count(),
            "bookmark": s.query(Bookmark).filter_by(post_id=post_id).count(),
            "follow": s.query(Follow).filter(
                (Follow.follower_id == user_id) | (Follow.following_id == user_id)
            ).count(),
            "notification": s.query(Notification).filter(
                (Notification.user_id == user_id) | (Notification.from_user_id == user_id)
            ).count(),
        }


def test_purge_remote_user_removes_account_posts_and_interactions(client, make_user, make_post):
    remote = _make_remote()
    local = make_user("alice")
    post = make_post(remote, content="<p>remote post</p>")

    with get_session() as s:
        s.add(Like(user_id=local.id, post_id=post.id))
        s.add(Bookmark(user_id=local.id, post_id=post.id))
        s.add(Follow(follower_id=local.id, following_id=remote.id, accepted=True))
        s.add(Notification(
            user_id=local.id,
            from_user_id=remote.id,
            notification_type="mention",
            post_id=post.id,
        ))
        s.commit()

    assert _purge_remote_user(remote.id) is True
    counts = _counts(remote.id, post.id)
    assert counts == {
        "user": 0,
        "post": 0,
        "like": 0,
        "bookmark": 0,
        "follow": 0,
        "notification": 0,
    }


def test_stale_remote_cleanup_removes_all_references(client, make_user, make_post):
    remote = _make_remote(username="stale@remote.test", remote_url="https://remote.test/users/stale")
    local = make_user("stale-local")
    local_post = make_post(local, content="<p>local post</p>")
    with get_session() as s:
        u = s.get(User, remote.id)
        u.created_at = datetime.datetime.now(datetime.UTC) - datetime.timedelta(days=40)
        s.add(Report(
            reporter_id=remote.id,
            target_type="post",
            target_id=local_post.id,
            reason="spam",
        ))
        s.add(Like(user_id=remote.id, post_id=local_post.id))
        s.add(UserBlock(user_id=remote.id, target_user_id=local.id))
        s.add(Notification(
            user_id=local.id,
            from_user_id=remote.id,
            notification_type="mention",
        ))
        lst = UserList(user_id=local.id, title="remote list")
        s.add(lst)
        s.flush()
        s.add(UserListMember(list_id=lst.id, member_id=remote.id))
        s.commit()
        list_id = lst.id

    _cleanup_remote_data()

    with get_session() as s:
        assert s.query(User).filter_by(id=remote.id).count() == 0
        assert s.query(Report).filter_by(reporter_id=remote.id).count() == 0
        assert s.query(Like).filter_by(user_id=remote.id).count() == 0
        assert s.query(UserBlock).filter_by(user_id=remote.id).count() == 0
        assert s.query(Notification).filter_by(from_user_id=remote.id).count() == 0
        assert s.query(UserListMember).filter_by(member_id=remote.id).count() == 0
        assert s.query(UserList).filter_by(id=list_id).count() == 1


def test_purge_remote_user_refuses_local_account(client, make_user):
    local = make_user("local-user")
    assert _purge_remote_user(local.id) is False
    with get_session() as s:
        assert s.query(User).filter_by(id=local.id).count() == 1


@pytest.mark.parametrize("status,expected", [(410, True), (404, False), (500, False), (None, False), (200, False)])
def test_only_410_triggers_purge(client, monkeypatch, status, expected):
    remote = _make_remote(username=f"carol{status}@remote.test", remote_url=f"https://remote.test/users/carol{status}")
    monkeypatch.setattr(cleanup_mod, "_fetch_actor_status", lambda *a, **k: status)

    assert _purge_gone_remote_actor(remote.id, remote.remote_url) is expected
    with get_session() as s:
        remaining = s.query(User).filter_by(id=remote.id).count()
    assert remaining == (0 if expected else 1)
