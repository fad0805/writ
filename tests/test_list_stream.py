"""List timeline SSE delivery tests."""
import json
from unittest.mock import patch

from app.core.broadcast import broadcast_post
from app.core.timeline_stream import _streams
from app.db.database import get_session
from app.models import Post, UserList, UserListMember
from app.serializers import _post_json


def _make_list(owner, members: list, show_boosts: bool = True) -> int:
    with get_session() as s:
        lst = UserList(user_id=owner.id, title="stream list")
        s.add(lst)
        s.flush()
        for member in members:
            s.add(UserListMember(
                list_id=lst.id,
                member_id=member.id,
                show_boosts=show_boosts,
            ))
        s.commit()
        return lst.id


def _capture(post, list_id: int, owner) -> list[dict]:
    with get_session() as s:
        live = s.query(Post).filter_by(id=post.id).first()
        payload = _post_json(live, s, None)
    streams = {1: {"queue": object(), "user_id": owner.id, "tl_type": "list", "list_id": list_id}}
    saved = dict(_streams)
    _streams.clear()
    _streams.update(streams)
    captured: list[dict] = []
    try:
        with patch(
            "app.core.broadcast.delivery._enqueue",
            side_effect=lambda queue, payload: captured.append(json.loads(payload)),
        ):
            broadcast_post(payload, post.author_id, post.visibility)
    finally:
        _streams.clear()
        _streams.update(saved)
    return captured


def test_list_stream_delivers_only_member_posts(make_user, make_post, auth_cookie):
    owner, _ = auth_cookie("owner")
    member = make_user("member")
    outsider = make_user("outsider")
    list_id = _make_list(owner, [member])

    member_post = make_post(member, content="<p>member post</p>")
    outsider_post = make_post(outsider, content="<p>outsider post</p>")

    assert [p["id"] for p in _capture(member_post, list_id, owner)] == [member_post.id]
    assert _capture(outsider_post, list_id, owner) == []


def test_list_stream_visibility_and_replies(
    make_user, make_post, make_follow, auth_cookie
):
    owner, _ = auth_cookie("owner")
    followed = make_user("followed")
    not_followed = make_user("not_followed")
    outsider = make_user("outsider")
    make_follow(owner, followed)
    list_id = _make_list(owner, [followed, not_followed])

    followed_private = make_post(followed, content="<p>followed private</p>", visibility="followers")
    not_followed_private = make_post(not_followed, content="<p>not followed private</p>", visibility="followers")
    reply_to_outsider = make_post(
        followed, content="<p>reply to outsider</p>", parent=make_post(outsider, content="<p>outsider</p>")
    )
    reply_to_member = make_post(
        followed, content="<p>reply to member</p>", parent=make_post(not_followed, content="<p>member</p>")
    )

    assert [p["id"] for p in _capture(followed_private, list_id, owner)] == [followed_private.id]
    assert _capture(not_followed_private, list_id, owner) == []
    assert _capture(reply_to_outsider, list_id, owner) == []
    assert [p["id"] for p in _capture(reply_to_member, list_id, owner)] == [reply_to_member.id]


def test_list_stream_hides_boost_when_member_setting_off(
    make_user, make_post, auth_cookie
):
    owner, _ = auth_cookie("owner")
    member = make_user("member")
    author = make_user("author")
    original = make_post(author, content="<p>original</p>")

    with get_session() as s:
        boost = Post(
            author_id=member.id,
            content="",
            visibility="public",
            number="list-boost",
            ap_id="http://localhost:3000/@x/list-boost",
            boost_of_id=original.id,
        )
        s.add(boost)
        s.commit()
        s.refresh(boost)
        boost_id = boost.id

    show_list = _make_list(owner, [member], show_boosts=True)
    hide_list = _make_list(owner, [member], show_boosts=False)
    with get_session() as s:
        boost = s.query(Post).filter_by(id=boost_id).first()
        assert [p["id"] for p in _capture(boost, show_list, owner)] == [boost.id]
        assert _capture(boost, hide_list, owner) == []
