"""Mastodon streaming compatibility endpoints."""


def test_streaming_health(client):
    r = client.get("/api/v1/streaming/health")
    assert r.status_code == 200
    assert r.text == "OK"


def test_instance_advertises_streaming_base_url(client):
    r = client.get("/api/v1/instance")
    assert r.status_code == 200
    streaming = r.json()["urls"]["streaming_api"]
    assert streaming.startswith("wss://")
    assert not streaming.endswith("/api/v1/streaming")
