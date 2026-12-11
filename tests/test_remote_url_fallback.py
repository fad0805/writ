"""WRIT/Mastodon URL fallback tests for remote post fetching."""
import app.core.activitypub._fetch_post as fetch_post
from app.db.database import get_session
from app.models import User
from app.routes.api._resolve import _normalize_remote_post_url

WRIT_POST_URL = "https://writ.daydream.ink/@siarte/c969539c"
MASTODON_POST_URL = "https://writ.daydream.ink/users/siarte/statuses/c969539c"
ACTOR_URL = "https://writ.daydream.ink/users/siarte"


class _FakeResponse:
    def __init__(self, status_code: int, data=None):
        self.status_code = status_code
        self._data = data
        self.headers = {"content-type": "application/activity+json"}
        self.text = ""

    def json(self):
        return self._data


def test_post_url_candidates_try_both_forms():
    assert fetch_post._post_url_candidates(WRIT_POST_URL) == [
        MASTODON_POST_URL,
        WRIT_POST_URL,
    ]
    assert fetch_post._post_url_candidates(MASTODON_POST_URL) == [
        MASTODON_POST_URL,
        WRIT_POST_URL,
    ]


def test_normalize_remote_post_url_supports_writ_style():
    assert _normalize_remote_post_url(WRIT_POST_URL) == MASTODON_POST_URL
    assert _normalize_remote_post_url(MASTODON_POST_URL) == WRIT_POST_URL


def test_ap_fetch_falls_back_from_mastodon_to_writ_url(make_user, monkeypatch):
    signer = make_user("signer")
    calls: list[str] = []
    note = {"id": WRIT_POST_URL, "type": "Note"}

    def _fake_get(url, headers=None, timeout=15):
        calls.append(url)
        if url == MASTODON_POST_URL:
            return _FakeResponse(404)
        return _FakeResponse(200, note)

    monkeypatch.setattr(fetch_post, "_safe_httpx_get", _fake_get)

    result = fetch_post._ap_fetch(MASTODON_POST_URL, signer)

    assert result == note
    assert calls == [MASTODON_POST_URL, WRIT_POST_URL]


def test_fetch_remote_post_falls_back_to_writ_url(make_user, monkeypatch):
    remote = make_user("siarte")
    with get_session() as s:
        row = s.query(User).filter_by(id=remote.id).first()
        row.is_remote = True
        row.remote_url = ACTOR_URL
        row.username = "siarte@writ.daydream.ink"
        s.commit()

    signer = make_user("local_signer")
    calls: list[str] = []
    note = {
        "id": WRIT_POST_URL,
        "type": "Note",
        "attributedTo": ACTOR_URL,
        "content": "<p>hello from writ</p>",
        "to": ["https://www.w3.org/ns/activitystreams#Public"],
        "cc": [],
    }

    def _fake_get(url, headers=None, timeout=10):
        calls.append(url)
        if url == MASTODON_POST_URL:
            return _FakeResponse(404)
        return _FakeResponse(200, note)

    monkeypatch.setattr(fetch_post, "validated_get", _fake_get)
    monkeypatch.setattr(fetch_post, "_resolve_actor", lambda url, **kwargs: remote)

    with get_session() as s:
        post = fetch_post._fetch_remote_post(MASTODON_POST_URL, signer, s)
        s.commit()
        assert post is not None
        assert post.ap_id == WRIT_POST_URL
        assert "hello from writ" in post.content

    assert calls == [MASTODON_POST_URL, WRIT_POST_URL]
