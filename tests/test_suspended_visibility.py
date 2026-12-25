"""정지된 계정이 일반 계정처럼 보이거나 원격에 빈 계정으로 남지 않는지 검증."""

from app.core.activitypub._inbound_interactions import _handle_delete
from app.db.database import get_session
from app.models import Post, User


def _ap_get(client, url):
    return client.get(url, headers={"Accept": "application/activity+json"})


def test_suspended_user_json_exposes_suspended_flag(client, auth_cookie, make_user):
    _, cookie = auth_cookie("viewer")
    target = make_user("suspended")
    with get_session() as s:
        u = s.get(User, target.id)
        u.is_suspended = True
        s.commit()

    r = client.get("/api/users/suspended", cookies=cookie)
    assert r.status_code == 200
    body = r.json()
    assert body["profile"]["is_suspended"] is True


def test_suspended_profile_hides_content(client, auth_cookie, make_user, make_post):
    _, cookie = auth_cookie("viewer")
    target = make_user("suspended")
    make_post(target, content="<p>secret</p>")
    with get_session() as s:
        u = s.get(User, target.id)
        u.is_suspended = True
        u.summary = "still here"
        s.commit()

    r = client.get("/api/users/suspended", cookies=cookie)
    assert r.status_code == 200
    body = r.json()
    assert body["profile"]["is_suspended"] is True
    assert body["profile"]["summary"] == ""
    assert body["posts"] == []
    assert body["novels"] == []
    assert body["followers"] == []
    assert body["following"] == []
    assert body["total_posts"] == 0


def test_suspended_actor_and_collections_return_410(client, make_user):
    target = make_user("suspended")
    with get_session() as s:
        u = s.get(User, target.id)
        u.is_suspended = True
        s.commit()

    for url in (
        "/users/suspended",
        "/@suspended",
        "/users/suspended/outbox",
        "/users/suspended/followers",
        "/users/suspended/following",
        "/users/suspended/featured",
        "/users/suspended/series",
    ):
        r = _ap_get(client, url)
        assert r.status_code == 410, url

    wf = client.get("/.well-known/webfinger?resource=acct:suspended@localhost:3000")
    assert wf.status_code == 410


def test_active_actor_still_served(client, make_user):
    make_user("alive")
    r = _ap_get(client, "/users/alive")
    assert r.status_code == 200
    assert r.json()["type"] == "Person"


def test_admin_suspend_purges_content_and_marks_suspended(
    client, auth_cookie, make_user, make_post
):
    _, admin_cookie = auth_cookie("admin", role="admin")
    target = make_user("baduser")
    post = make_post(target, content="<p>bad post</p>")

    r = client.post(
        "/api/admin/users/suspend",
        data={"user_ids": str(target.id)},
        cookies=admin_cookie,
    )
    assert r.status_code == 200

    with get_session() as s:
        u = s.get(User, target.id)
        assert u.is_suspended is True
        assert s.get(Post, post.id) is None

    assert _ap_get(client, "/users/baduser").status_code == 410


def test_inbound_actor_delete_purges_remote_account(client, make_user, make_post):
    local = make_user("local")
    with get_session() as s:
        remote = User(
            username="remote@example.test",
            display_name="Remote",
            email="remote@example.test.invalid",
            password_hash="remote",
            private_key="priv",
            public_key="pub",
            is_remote=True,
            remote_url="https://example.test/users/remote",
            inbox_url="https://example.test/users/remote/inbox",
        )
        s.add(remote)
        s.commit()
        s.refresh(remote)
        remote_id = remote.id
    remote_post = make_post(remote, content="<p>remote post</p>")

    status, _ = _handle_delete({
        "id": "https://example.test/users/remote#delete",
        "type": "Delete",
        "actor": "https://example.test/users/remote",
        "object": "https://example.test/users/remote",
    })
    assert status == 200

    with get_session() as s:
        assert s.get(User, remote_id) is None
        assert s.get(Post, remote_post.id) is None
        assert s.get(User, local.id) is not None


def test_admin_suspend_removes_signup_notification_from_admin(
    client, auth_cookie, make_user
):
    import json

    from app.models import Notification

    admin, admin_cookie = auth_cookie("admin", role="admin")
    target = make_user("newbie")
    with get_session() as s:
        notif = Notification(
            user_id=admin.id,
            from_user_id=target.id,
            notification_type="moderation",
            metadata_json=json.dumps({
                "type": "new_user",
                "user_id": target.id,
                "username": target.username,
                "display_name": target.display_name,
            }),
        )
        s.add(notif)
        s.commit()
        notif_id = notif.id

    r = client.post(
        "/api/admin/users/suspend",
        data={"user_ids": str(target.id)},
        cookies=admin_cookie,
    )
    assert r.status_code == 200
    with get_session() as s:
        assert s.get(Notification, notif_id) is None


def test_notifications_hide_suspended_sender(client, auth_cookie, make_user):
    import json

    from app.models import Notification

    viewer, cookie = auth_cookie("viewer")
    target = make_user("suspended")
    with get_session() as s:
        u = s.get(User, target.id)
        u.is_suspended = True
        n = Notification(
            user_id=viewer.id,
            from_user_id=target.id,
            notification_type="moderation",
            metadata_json=json.dumps({"type": "new_user"}),
        )
        s.add(n)
        s.commit()

    r = client.get("/api/notifications", cookies=cookie)
    assert r.status_code == 200
    assert all(n["from_user"]["username"] != "suspended" for n in r.json()["notifications"])
