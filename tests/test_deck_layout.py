"""사용자별 덱 모드 레이아웃 저장 테스트."""


def test_deck_layout_persists_per_user(client, auth_cookie):
    _alice, alice_cookie = auth_cookie("alice")
    _bob, bob_cookie = auth_cookie("bob")

    layout = [
        {"kind": "home"},
        {"kind": "tag", "tag": "writ"},
        {"kind": "bookmarks"},
    ]
    r = client.post("/api/deck/layout", json={"columns": layout}, cookies=alice_cookie)
    assert r.status_code == 200, r.text
    assert r.json()["columns"] == layout

    r = client.get("/api/deck/layout", cookies=alice_cookie)
    assert r.status_code == 200
    assert r.json()["configured"] is True
    assert r.json()["columns"] == layout

    r = client.get("/api/deck/layout", cookies=bob_cookie)
    assert r.status_code == 200
    assert r.json()["configured"] is False
    assert r.json()["columns"] == []


def test_deck_layout_sanitizes_and_dedupes(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")

    r = client.post(
        "/api/deck/layout",
        json={
            "columns": [
                {"kind": "home"},
                {"kind": "home"},
                {"kind": "tag", "tag": "#Writ"},
                {"kind": "nope"},
            ]
        },
        cookies=cookie,
    )
    assert r.status_code == 200, r.text
    assert r.json()["columns"] == [
        {"kind": "home"},
        {"kind": "tag", "tag": "writ"},
    ]

    r = client.post("/api/deck/layout", json={"columns": []}, cookies=cookie)
    assert r.status_code == 200
    assert r.json()["columns"] == []

    r = client.get("/api/deck/layout", cookies=cookie)
    assert r.json()["configured"] is True
    assert r.json()["columns"] == []


def test_deck_layout_allows_duplicate_search_and_tag_columns(client, auth_cookie):
    _alice, cookie = auth_cookie("alice")

    layout = [
        {"kind": "search", "id": "search-1", "query": "first"},
        {"kind": "search", "id": "search-2", "query": "second"},
        {"kind": "tag", "id": "tag-1", "tag": "#Writ"},
        {"kind": "tag", "id": "tag-2", "tag": "writ"},
    ]
    r = client.post("/api/deck/layout", json={"columns": layout}, cookies=cookie)
    assert r.status_code == 200, r.text
    assert r.json()["columns"] == [
        {"kind": "search", "id": "search-1", "query": "first"},
        {"kind": "search", "id": "search-2", "query": "second"},
        {"kind": "tag", "id": "tag-1", "tag": "writ"},
        {"kind": "tag", "id": "tag-2", "tag": "writ"},
    ]
