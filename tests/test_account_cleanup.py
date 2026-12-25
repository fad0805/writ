"""미인증/정지 계정 보존 기간 만료 후 자동 삭제 테스트."""

import datetime

from app.core.workers import _run_account_cleanup_once
from app.db.database import get_session
from app.models import Notification, Post, User


def _ago(days: int) -> datetime.datetime:
    return datetime.datetime.now(datetime.UTC) - datetime.timedelta(days=days)


def test_old_unverified_account_is_anonymized(make_user, make_post):
    user = make_user("unverified_old")
    post = make_post(user, content="<p>old unverified</p>")
    with get_session() as s:
        u = s.get(User, user.id)
        u.email_verified = False
        u.created_at = _ago(30)
        s.commit()

    assert _run_account_cleanup_once() == 1

    with get_session() as s:
        u = s.get(User, user.id)
        assert u is not None
        assert u.is_deactivated is True
        assert u.display_name == "탈퇴한 회원"
        assert u.summary == ""
        assert u.email == f"deleted_{user.id}@deleted.local"
        assert u.profile_image == ""
        assert s.get(Post, post.id) is None


def test_recent_unverified_and_verified_accounts_are_kept(make_user):
    old_verified = make_user("verified_old")
    recent_unverified = make_user("unverified_recent")
    with get_session() as s:
        u = s.get(User, old_verified.id)
        u.email_verified = True
        u.created_at = _ago(365)
        u2 = s.get(User, recent_unverified.id)
        u2.email_verified = False
        u2.created_at = _ago(3)
        s.commit()

    assert _run_account_cleanup_once() == 0

    with get_session() as s:
        assert s.get(User, old_verified.id).is_deactivated is False
        assert s.get(User, recent_unverified.id).is_deactivated is False


def test_old_suspended_account_is_anonymized(make_user):
    user = make_user("suspended_old")
    with get_session() as s:
        u = s.get(User, user.id)
        u.is_suspended = True
        u.suspended_at = _ago(60)
        s.commit()

    assert _run_account_cleanup_once() == 1

    with get_session() as s:
        u = s.get(User, user.id)
        assert u.is_deactivated is True
        assert u.is_suspended is False
        assert u.suspended_at is None


def test_recently_suspended_account_is_kept(make_user):
    user = make_user("suspended_recent")
    with get_session() as s:
        u = s.get(User, user.id)
        u.is_suspended = True
        u.suspended_at = _ago(5)
        s.commit()

    assert _run_account_cleanup_once() == 0

    with get_session() as s:
        u = s.get(User, user.id)
        assert u.is_suspended is True
        assert u.is_deactivated is False


def test_staff_accounts_are_not_auto_deleted(make_user):
    admin = make_user("admin_old", role="admin")
    with get_session() as s:
        u = s.get(User, admin.id)
        u.email_verified = False
        u.created_at = _ago(365)
        s.commit()

    assert _run_account_cleanup_once() == 0

    with get_session() as s:
        assert s.get(User, admin.id).is_deactivated is False


def test_cleanup_removes_notifications_from_deleted_account(make_user):
    old = make_user("old_unverified")
    other = make_user("other")
    with get_session() as s:
        u = s.get(User, old.id)
        u.email_verified = False
        u.created_at = _ago(30)
        n = Notification(
            user_id=other.id,
            from_user_id=old.id,
            notification_type="follow",
        )
        s.add(n)
        s.commit()
        nid = n.id

    assert _run_account_cleanup_once() == 1
    with get_session() as s:
        assert s.query(Notification).filter_by(id=nid).first() is None


def test_admin_suspend_sets_and_unsuspend_clears_suspended_at(
    client, auth_cookie, make_user
):
    _, cookie = auth_cookie("admin", role="admin")
    target = make_user("target")
    r = client.post(
        "/api/admin/users/suspend",
        data={"user_ids": str(target.id)},
        cookies=cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        assert s.get(User, target.id).suspended_at is not None

    r = client.post(
        "/api/admin/users/unsuspend",
        data={"user_ids": str(target.id)},
        cookies=cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        assert s.get(User, target.id).suspended_at is None
