"""Boost falloff deduplication for timeline entries."""

# Mastodon FeedManager::REBLOG_FALLOFF 와 동일한 값.
# 타임라인 최신 N개 안에 원글(또는 같은 원글의 부스트)이 이미 있으면
# 새 부스트를 다시 끌어올리지 않는다. N개 밖으로 밀려난 뒤에는 다시 노출된다.
REBLOG_FALLOFF = 80


def _apply_boost_falloff(posts, falloff: int = REBLOG_FALLOFF):
    """최신순 게시물 목록에서 최근 ``falloff``개 안의 같은 원글 중복을 제거한다.

    입력/출력 모두 최신순이다. Mastodon 은 피드에 항목을 삽입할 때 오래된
    순서대로 처리하므로, 여기서도 과거 -> 현재 순으로 훑으면서 최근에 보인
    원글 id 집합을 유지한다. 원글과 부스트 포인터는 같은 원글 id 로 취급한다.
    """
    if not posts:
        return []

    from collections import deque

    active: set[int] = set()
    window: deque[int] = deque()
    kept_oldest_first = []

    for post in reversed(posts):
        old_new_id = post.boost_of_id or post.id
        if old_new_id in active:
            continue
        kept_oldest_first.append(post)
        window.append(old_new_id)
        active.add(old_new_id)
        if len(window) > falloff:
            active.discard(window.popleft())

    kept_oldest_first.reverse()
    return kept_oldest_first


def _aggregate_boost_groups(feed_dicts, falloff: int = REBLOG_FALLOFF):
    """직렬화된 최신순 피드 딕셔너리에도 동일한 부스트 falloff 규칙을 적용한다."""
    if not feed_dicts:
        return []

    from collections import deque

    active: set[int] = set()
    window: deque[int] = deque()
    kept_oldest_first = []

    for d in reversed(feed_dicts):
        if not d:
            continue
        old_new_id = d.get("boost_of_id") or d["id"]
        if old_new_id in active:
            continue
        kept_oldest_first.append(d)
        window.append(old_new_id)
        active.add(old_new_id)
        if len(window) > falloff:
            active.discard(window.popleft())

    kept_oldest_first.reverse()
    return kept_oldest_first
