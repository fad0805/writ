"""로컬 부스트 시 새 부스트 포인터가 타임라인 스트림으로 브로드캐스트되는지 검증."""

from unittest.mock import patch

from app.core.interactions import boost_post
from app.db.database import get_session
from app.models import Post


def test_local_boost_broadcasts_pointer(auth_cookie, make_post):
    booster, _ = auth_cookie("booster")
    author, _ = auth_cookie("author")
    original = make_post(author, content="<p>original</p>")

    calls = []
    with patch("app.core.interactions.broadcast_post", side_effect=lambda *a, **k: calls.append((a, k))):
        with get_session() as s:
            boost_post(s, booster, original.id)

    pointer_calls = [call for call in calls if call[0][0].get("boost_of_id") == original.id]
    assert len(pointer_calls) == 1
    payload, author_id, visibility = pointer_calls[0][0]
    assert author_id == booster.id
    assert visibility == "public"
    assert payload["id"] != original.id
    assert payload["boost_of_id"] == original.id
    assert payload["boosted_by"][0]["id"] == booster.id

    with get_session() as s:
        pointer = s.query(Post).filter_by(
            author_id=booster.id, boost_of_id=original.id
        ).first()
        assert pointer is not None
        assert payload["id"] == pointer.id
