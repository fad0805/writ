"""리모트 계정의 실제 가입일(actor `published`) 저장 및 직렬화 회귀 테스트."""
import datetime

from app.core.activitypub import _actor_resolver as ar
from app.routes.api._admin import actions as admin_actions
from app.db.database import get_session
from app.models import User
from app.serializers import _user_json
from app.utils.datetime import _fmt_dt

ACTOR_URL = "https://remote.example/users/eve"
PUBLISHED = "2020-01-02T03:04:05Z"
EXPECTED_KST = "2020-01-02T12:04:05+09:00"


def _actor_payload(**overrides):
    payload = {
        "id": ACTOR_URL,
        "preferredUsername": "eve",
        "name": "Eve",
        "inbox": f"{ACTOR_URL}/inbox",
        "published": PUBLISHED,
    }
    payload.update(overrides)
    return payload


def test_new_remote_actor_stores_published_as_created_at(make_user, monkeypatch):
    monkeypatch.setattr(ar, "_fetch_ap_json", lambda url, **kwargs: _actor_payload())

    with get_session():
        remote = ar._resolve_actor(ACTOR_URL, lightweight=True)
        assert remote is not None
        assert remote.is_remote is True
        assert _fmt_dt(remote.remote_created_at) == EXPECTED_KST
        assert _user_json(remote)["created_at"] == EXPECTED_KST


def test_existing_remote_actor_refresh_updates_published(make_user, monkeypatch):
    local = make_user("legacy")
    with get_session() as s:
        row = s.query(User).filter_by(id=local.id).first()
        row.is_remote = True
        row.remote_url = ACTOR_URL
        s.commit()

    monkeypatch.setattr(ar, "_fetch_ap_json", lambda url, **kwargs: _actor_payload())
    with get_session():
        remote = ar._resolve_actor(ACTOR_URL, force_refresh=True, lightweight=True)
        assert remote is not None
        assert _fmt_dt(remote.remote_created_at) == EXPECTED_KST
        assert _user_json(remote)["created_at"] == EXPECTED_KST


def test_remote_actor_without_published_falls_back_to_local_created_at(make_user, monkeypatch):
    monkeypatch.setattr(ar, "_fetch_ap_json", lambda url, **kwargs: _actor_payload(published="not-a-date"))

    with get_session():
        remote = ar._resolve_actor(ACTOR_URL, lightweight=True)
        assert remote is not None
        assert remote.remote_created_at is None
        # 리모트 published가 없거나 잘못되면 로컬에 저장된 기존 생성 시각을 유지한다.
        assert _user_json(remote)["created_at"] == _fmt_dt(remote.created_at)


def test_existing_remote_actor_keeps_published_when_refresh_has_no_valid_date(make_user, monkeypatch):
    local = make_user("keeps")
    stored = datetime.datetime(2019, 5, 6, 7, 8, 9, tzinfo=datetime.UTC)
    with get_session() as s:
        row = s.query(User).filter_by(id=local.id).first()
        row.is_remote = True
        row.remote_url = ACTOR_URL
        row.remote_created_at = stored
        s.commit()

    monkeypatch.setattr(ar, "_fetch_ap_json", lambda url, **kwargs: _actor_payload(published=""))
    with get_session():
        remote = ar._resolve_actor(ACTOR_URL, force_refresh=True, lightweight=True)
        assert remote is not None
        assert _fmt_dt(remote.remote_created_at) == "2019-05-06T16:08:09+09:00"


def test_misskey_actor_without_published_fetches_created_at_from_api(make_user, monkeypatch):
    payload = _actor_payload(published=None)
    payload.pop("published")
    payload["_misskey_summary"] = ""
    payload["isCat"] = False
    calls = []

    def fake_post(url, data, **kwargs):
        calls.append((url, data))
        return {"createdAt": "2023-11-29T00:16:52.918Z"}

    monkeypatch.setattr(ar, "_fetch_ap_json", lambda url, **kwargs: payload)
    monkeypatch.setattr(ar, "safe_post_json", fake_post)

    with get_session():
        remote = ar._resolve_actor(ACTOR_URL, lightweight=True)
        assert remote is not None
        assert calls == [("https://remote.example/api/users/show", {"username": "eve"})]
        assert _fmt_dt(remote.remote_created_at) == "2023-11-29T09:16:52.918000+09:00"
        assert _user_json(remote)["created_at"] == "2023-11-29T09:16:52.918000+09:00"


def test_admin_refresh_profile_updates_remote_created_date(client, make_user, auth_cookie, monkeypatch):
    _, cookie = auth_cookie("boss", role="admin")
    local = make_user("adminrefresh")
    old = datetime.datetime(2018, 1, 1, tzinfo=datetime.UTC)
    with get_session() as s:
        row = s.query(User).filter_by(id=local.id).first()
        row.is_remote = True
        row.remote_url = ACTOR_URL
        row.remote_created_at = old
        s.commit()

    monkeypatch.setattr(ar, "_fetch_ap_json", lambda url, **kwargs: _actor_payload())
    monkeypatch.setattr(ar, "_fetch_remote_count", lambda *a, **k: 0)
    monkeypatch.setattr(ar, "_fetch_remote_featured", lambda *a, **k: None)
    monkeypatch.setattr(admin_actions, "_fetch_remote_count", lambda *a, **k: 0)
    monkeypatch.setattr(admin_actions, "sync_remote_series", lambda *a, **k: None)

    r = client.post(f"/api/admin/users/{local.id}/refresh-profile", cookies=cookie)
    assert r.status_code == 200
    detail = client.get(f"/api/admin/users/{local.id}", cookies=cookie).json()
    assert detail["created_at"] == "2020-01-02 03:04:05"
