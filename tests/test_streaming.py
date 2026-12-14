"""Mastodon streaming compatibility endpoints."""

import json
import secrets

import pytest
from starlette.websockets import WebSocketDisconnect

from app.core.eventbus import broadcast
from app.db.database import get_session
from app.models import MastodonAccessToken, MastodonApp


def _bearer(user):
    token = secrets.token_urlsafe(24)
    with get_session() as s:
        app = s.query(MastodonApp).first()
        if not app:
            app = MastodonApp(
                client_name="test-app",
                client_id=f"test-cid-{token[:8]}",
                client_secret="test-secret",
                scopes="read write",
            )
            s.add(app)
            s.flush()
        s.add(
            MastodonAccessToken(
                access_token=token,
                app_id=app.id,
                user_id=user.id,
                scopes="read",
            )
        )
        s.commit()
    return f"Bearer {token}"


def test_streaming_health(client):
    r = client.get("/api/v1/streaming/health")
    assert r.status_code == 200
    assert r.text == "OK"


def test_instance_advertises_streaming_base_url(client):
    r = client.get("/api/v1/instance")
    assert r.status_code == 200
    data = r.json()
    streaming = data["urls"]["streaming_api"]
    assert streaming.startswith("wss://")
    assert not streaming.endswith("/api/v1/streaming")
    assert data["configuration"]["urls"]["streaming"] == streaming


def test_streaming_base_requires_auth(client):
    r = client.get("/api/v1/streaming")
    assert r.status_code == 401


def test_streaming_path_requires_auth(client):
    r = client.get("/api/v1/streaming/user")
    assert r.status_code == 401


def test_streaming_sse_disables_proxy_compression(client, make_user):
    """SSE must not be gzip-buffered by the Next.js rewrite proxy."""
    user = make_user("sseuser")
    with client.stream(
        "GET",
        "/api/v1/streaming/public",
        headers={"Authorization": _bearer(user)},
    ) as r:
        assert r.status_code == 200
        assert "no-transform" in r.headers["cache-control"]


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/streaming/?stream=public",
        "/api/v1/streaming/public",
        "/api/v1/streaming/public/",
    ],
)
def test_websocket_stream_accepts_bearer_token(client, make_user, make_post, path):
    user = make_user("wsuser")
    post = make_post(user)
    headers = {"Authorization": _bearer(user)}

    with client.websocket_connect(path, headers=headers) as ws:
        broadcast("new_post", {"post_id": post.id, "author_id": user.id})
        message = ws.receive_json()

    assert message["event"] == "update"
    payload = json.loads(message["payload"])
    assert payload["id"] == str(post.id)


def test_websocket_stream_rejects_anonymous(client):
    with pytest.raises(WebSocketDisconnect), client.websocket_connect(
        "/api/v1/streaming/public"
    ):
        pass
