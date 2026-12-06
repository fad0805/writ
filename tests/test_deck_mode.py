"""Deck mode user preference tests."""


def test_deck_mode_setting_persists(client, auth_cookie):
    _user, cookie = auth_cookie("alice")

    r = client.post("/api/settings/update", data={"deck_mode": "true"}, cookies=cookie)
    assert r.status_code == 200, r.text

    r = client.get("/api/auth/me", cookies=cookie)
    assert r.status_code == 200
    assert r.json()["deck_mode"] is True

    r = client.post("/api/settings/update", data={"deck_mode": "false"}, cookies=cookie)
    assert r.status_code == 200, r.text

    r = client.get("/api/auth/me", cookies=cookie)
    assert r.status_code == 200
    assert r.json()["deck_mode"] is False
