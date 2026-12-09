"""Mastodon streaming compatibility endpoints."""


def test_streaming_health(client):
    r = client.get("/api/v1/streaming/health")
    assert r.status_code == 200
    assert r.text == "OK"
