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


def _receive_update(ws):
    message = ws.receive_json()
    assert message["event"] == "update"
    return json.loads(message["payload"])


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/streaming/?stream=user",
        "/api/v1/streaming/user",
    ],
)
def test_home_stream_delivers_followed_posts_and_skips_strangers(
    client, make_user, make_post, make_follow, path
):
    alice = make_user("alice")
    bob = make_user("bob")
    carol = make_user("carol")
    make_follow(alice, bob, accepted=True)

    bob_followers = make_post(bob, content="bob followers only", visibility="followers")
    carol_public = make_post(carol, content="carol public", visibility="public")
    bob_public = make_post(bob, content="bob public", visibility="public")
    headers = {"Authorization": _bearer(alice)}

    with client.websocket_connect(path, headers=headers) as ws:
        broadcast("new_post", {"post_id": bob_followers.id, "author_id": bob.id})
        broadcast("new_post", {"post_id": carol_public.id, "author_id": carol.id})
        broadcast("new_post", {"post_id": bob_public.id, "author_id": bob.id})

        first = _receive_update(ws)
        second = _receive_update(ws)

    assert first["id"] == str(bob_followers.id)
    assert first["visibility"] == "private"
    assert second["id"] == str(bob_public.id)


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/streaming/?stream=public",
        "/api/v1/streaming/public",
    ],
)
def test_public_stream_skips_followers_only_posts(
    client, make_user, make_post, make_follow, path
):
    alice = make_user("alice")
    bob = make_user("bob")
    carol = make_user("carol")
    make_follow(alice, bob, accepted=True)

    bob_followers = make_post(bob, content="bob followers only", visibility="followers")
    carol_public = make_post(carol, content="carol public", visibility="public")
    headers = {"Authorization": _bearer(alice)}

    with client.websocket_connect(path, headers=headers) as ws:
        broadcast("new_post", {"post_id": bob_followers.id, "author_id": bob.id})
        broadcast("new_post", {"post_id": carol_public.id, "author_id": carol.id})
        payload = _receive_update(ws)

    assert payload["id"] == str(carol_public.id)
    assert payload["visibility"] == "public"


def test_sse_message_helper_filters_home_and_public_streams(
    make_user, make_post, make_follow
):
    from app.routes.streaming import _mastodon_sse_message

    alice = make_user("alice")
    bob = make_user("bob")
    carol = make_user("carol")
    make_follow(alice, bob, accepted=True)

    bob_followers = make_post(bob, content="bob followers only", visibility="followers")
    carol_public = make_post(carol, content="carol public", visibility="public")

    bob_raw = f"event: new_post\ndata: {json.dumps({'post_id': bob_followers.id})}\n\n"
    carol_raw = f"event: new_post\ndata: {json.dumps({'post_id': carol_public.id})}\n\n"

    home_msg = _mastodon_sse_message(bob_raw, alice.id, "user", {})
    assert home_msg is not None
    assert "bob followers only" in home_msg
    assert _mastodon_sse_message(carol_raw, alice.id, "user", {}) is None

    assert _mastodon_sse_message(bob_raw, alice.id, "public", {}) is None
    public_msg = _mastodon_sse_message(carol_raw, alice.id, "public", {})
    assert public_msg is not None
    assert "carol public" in public_msg
