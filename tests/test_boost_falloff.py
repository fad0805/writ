"""Mastodon FeedManager::REBLOG_FALLOFF 와 동일한 부스트 재노출 규칙 테스트."""
from app.core.feed.aggregator import REBLOG_FALLOFF, _apply_boost_falloff
from app.db.database import get_session
from app.models import Post


def _make_boost(author, original, number):
    with get_session() as s:
        p = Post(
            author_id=author.id,
            content="",
            visibility="public",
            number=number,
            ap_id=f"http://localhost:3000/@x/{number}",
            boost_of_id=original.id,
        )
        s.add(p)
        s.commit()
        s.refresh(p)
        return p


def test_boost_suppressed_when_original_is_recent(make_user, make_post, make_follow, auth_cookie, client):
    viewer, cookie = auth_cookie("viewer")
    author = make_user("author")
    booster = make_user("booster")
    make_follow(viewer, author)
    make_follow(viewer, booster)

    original = make_post(author, content="<p>original</p>")
    boost = _make_boost(booster, original, "boost-recent")

    r = client.get("/api/timeline/home", cookies=cookie, params={"limit": 20})
    ids = [p["id"] for p in r.json()["posts"]]
    assert original.id in ids
    assert boost.id not in ids


def test_boost_reappears_after_falloff_window(make_user, make_post, make_follow, auth_cookie, client):
    viewer, cookie = auth_cookie("viewer")
    author = make_user("author")
    booster = make_user("booster")
    make_follow(viewer, author)
    make_follow(viewer, booster)

    original = make_post(author, content="<p>original</p>")
    first_boost = _make_boost(booster, original, "boost-1")
    for i in range(REBLOG_FALLOFF):
        make_post(author, content=f"<p>filler {i}</p>")
    second_boost = _make_boost(booster, original, "boost-2")

    r = client.get("/api/timeline/home", cookies=cookie, params={"limit": 100})
    ids = [p["id"] for p in r.json()["posts"]]
    assert second_boost.id in ids
    assert first_boost.id not in ids
    assert original.id in ids
    # 최신 항목이 맨 위에 온다.
    assert ids[0] == second_boost.id


def test_boost_still_suppressed_one_item_before_falloff(make_user, make_post, make_follow, auth_cookie, client):
    viewer, cookie = auth_cookie("viewer")
    author = make_user("author")
    booster = make_user("booster")
    make_follow(viewer, author)
    make_follow(viewer, booster)

    original = make_post(author, content="<p>original</p>")
    for i in range(REBLOG_FALLOFF - 1):
        make_post(author, content=f"<p>filler {i}</p>")
    boost = _make_boost(booster, original, "boost-boundary")

    r = client.get("/api/timeline/home", cookies=cookie, params={"limit": 100})
    ids = [p["id"] for p in r.json()["posts"]]
    assert boost.id not in ids
    assert original.id in ids


def test_apply_boost_falloff_keeps_oldest_then_allows_after_window():
    class P:
        def __init__(self, id, boost_of_id=None):
            self.id = id
            self.boost_of_id = boost_of_id

    # 최신순 입력: 원글(1) -> 79개 일반 글 -> 두 번째 부스트(100)
    original = P(1)
    fillers = [P(10 + i) for i in range(REBLOG_FALLOFF - 1)]
    boost2 = P(100, boost_of_id=1)
    chronological = [original, *fillers, boost2]
    newest_first = list(reversed(chronological))
    kept = _apply_boost_falloff(newest_first)
    assert boost2 not in kept
    assert original in kept

    # 80개 일반 글을 사이에 두면 두 번째 부스트가 다시 노출된다.
    fillers80 = [P(200 + i) for i in range(REBLOG_FALLOFF)]
    boost3 = P(300, boost_of_id=1)
    # 부스트는 1번이 아니라 원글 기준으로 판정되어야 한다.
    newest_first2 = [boost3, *reversed(fillers80), boost2, original]
    kept2 = _apply_boost_falloff(newest_first2)
    assert boost3 in kept2
