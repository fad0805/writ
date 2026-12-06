"""검색 결과에서 탈퇴한 사용자와 그들의 글/시리즈를 제외한다."""

from app.db.database import get_session
from app.models import Novel, User


def test_search_excludes_deactivated_users(client, auth_cookie, make_user, make_post):
    ghost = make_user("ghost")
    post = make_post(ghost, content="<p>ghost searchable post</p>", visibility="public")

    with get_session() as s:
        ghost_db = s.query(User).filter_by(id=ghost.id).first()
        ghost_db.is_deactivated = True
        novel = Novel(
            author_id=ghost.id,
            title="ghost series",
            number="g1",
            visibility="public",
            is_published=True,
        )
        s.add(novel)
        s.commit()
        s.refresh(novel)
        novel_id = novel.id

    r = client.get("/api/search?q=ghost")
    assert r.status_code == 200
    data = r.json()
    assert all(u["username"] != "ghost" for u in data["users"])
    assert all(p["id"] != post.id for p in data["posts"])
    assert all(n["id"] != novel_id for n in data["novels"])

    _viewer, cookie = auth_cookie("viewer")

    r = client.get("/api/search/series?q=ghost", cookies=cookie)
    assert r.status_code == 200
    assert all(n["id"] != novel_id for n in r.json()["series"])

    r = client.get("/api/search/users?q=ghost", cookies=cookie)
    assert r.status_code == 200
    assert all(u["username"] != "ghost" for u in r.json()["users"])
