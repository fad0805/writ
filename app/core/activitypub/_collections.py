import logging

from sqlalchemy import func

from app.db.database import get_session
from app.models import Episode, Follow, Novel, Post, SeriesFollow, User
from app.utils.ap_context import WRIT_CONTEXT
from app.utils.to_ap_series import (
    ensure_series_keypair,
    series_followers_uri,
    series_outbox_uri,
    to_ap_create_episode,
    to_ap_episode,
    to_ap_series,
)
from app.utils.to_ap_serializer import to_ap_create, to_ap_note

logger = logging.getLogger("writ.activitypub")


def get_outbox(username: str, page: int | None = None):
    with get_session() as session:
        user = session.query(User).filter_by(username=username).first()
        if not user:
            return None

        query = session.query(Post).filter(
            Post.author_id == user.id,
            Post.is_deleted == False,
            Post.novel_id.is_(None),
            Post.visibility.in_(["public", "unlisted", "home"]),
        ).order_by(Post.created_at.desc())

        total = query.count()
        outbox_url = user.outbox_uri()
        if page is not None:
            offset = (page - 1) * 20
            posts = query.offset(offset).limit(20).all()
            items = [to_ap_create(p) for p in posts]
            return {
                "@context": "https://www.w3.org/ns/activitystreams",
                "id": f"{outbox_url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": outbox_url,
                "orderedItems": items,
                "next": f"{outbox_url}?page={page + 1}" if offset + 20 < total else None,
                "prev": f"{outbox_url}?page={page - 1}" if page > 1 else None,
            }
        return {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": outbox_url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{outbox_url}?page=1",
        }


def get_followers(username: str, page: int | None = None):
    with get_session() as session:
        user = session.query(User).filter_by(username=username).first()
        if not user:
            return None

        if user.follow_list_visibility == "private":
            return {"@context": "https://www.w3.org/ns/activitystreams", "id": user.followers_uri(), "type": "OrderedCollection", "totalItems": 0, "first": f"{user.followers_uri()}?page=1"}

        query = session.query(Follow).filter(
            Follow.following_id == user.id,
            Follow.accepted == True,
        )

        total = query.count()
        url = user.followers_uri()

        if page is not None:
            offset = (page - 1) * 20
            follows = query.offset(offset).limit(20).all()
            items = [f.follower.actor_uri() for f in follows]
            return {
                "@context": "https://www.w3.org/ns/activitystreams",
                "id": f"{url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": url,
                "orderedItems": items,
            }
        return {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{url}?page=1",
        }


def get_following(username: str, page: int | None = None):
    with get_session() as session:
        user = session.query(User).filter_by(username=username).first()
        if not user:
            return None

        if user.follow_list_visibility == "private":
            return {"@context": "https://www.w3.org/ns/activitystreams", "id": user.following_uri(), "type": "OrderedCollection", "totalItems": 0, "first": f"{user.following_uri()}?page=1"}

        query = session.query(Follow).filter(
            Follow.follower_id == user.id,
            Follow.accepted == True,
        )

        total = query.count()
        url = user.following_uri()

        if page is not None:
            offset = (page - 1) * 20
            follows = query.offset(offset).limit(20).all()
            items = [f.following.actor_uri() for f in follows]
            return {
                "@context": "https://www.w3.org/ns/activitystreams",
                "id": f"{url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": url,
                "orderedItems": items,
            }
        return {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{url}?page=1",
        }


def get_featured(username: str, page: int | None = None):
    with get_session() as session:
        user = session.query(User).filter_by(username=username).first()
        if not user:
            return None
        pinned_ids = user.pinned_posts or []
        if not pinned_ids:
            featured_url = user.featured_uri()
            return {
                "@context": "https://www.w3.org/ns/activitystreams",
                "id": featured_url,
                "type": "OrderedCollection",
                "totalItems": 0,
                "first": f"{featured_url}?page=1",
            }

        posts = session.query(Post).filter(
            Post.id.in_(pinned_ids),
            Post.is_deleted == False,
        ).all()
        posts_dict = {p.id: p for p in posts}
        ordered = [posts_dict[pid] for pid in pinned_ids if pid in posts_dict]

        featured_url = user.featured_uri()
        total = len(ordered)
        if page is not None:
            offset = (page - 1) * 20
            page_posts = ordered[offset:offset + 20]
            items = [to_ap_note(p) for p in page_posts]
            return {
                "@context": "https://www.w3.org/ns/activitystreams",
                "id": f"{featured_url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": featured_url,
                "orderedItems": items,
                "next": f"{featured_url}?page={page + 1}" if offset + 20 < total else None,
                "prev": f"{featured_url}?page={page - 1}" if page > 1 else None,
            }
        return {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": featured_url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{featured_url}?page=1",
        }


def _series_episode_counts(session, novel_ids: list[int]) -> dict[int, int]:
    if not novel_ids:
        return {}
    return {
        novel_id: count
        for novel_id, count in session.query(Episode.novel_id, func.count(Episode.id))
        .filter(Episode.novel_id.in_(novel_ids), Episode.is_deleted == False)
        .group_by(Episode.novel_id)
        .all()
    }


def get_series_collection(username: str, page: int | None = None):
    with get_session() as session:
        user = session.query(User).filter_by(username=username, is_remote=False).first()
        if not user:
            return None
        query = session.query(Novel).filter(
            Novel.author_id == user.id,
            Novel.is_remote == False,
            Novel.is_deleted == False,
            Novel.visibility.in_(["public", "unlisted"]),
        ).order_by(Novel.created_at.desc())
        total = query.count()
        collection_url = f"{user.actor_uri().rstrip('/')}/series"
        if page is not None:
            offset = (page - 1) * 20
            novels = query.offset(offset).limit(20).all()
            counts = _series_episode_counts(session, [n.id for n in novels])
            for novel in novels:
                ensure_series_keypair(novel, session)
            session.commit()
            items = [to_ap_series(n, episode_count=counts.get(n.id, 0)) for n in novels]
            return {
                "@context": ["https://www.w3.org/ns/activitystreams", WRIT_CONTEXT],
                "id": f"{collection_url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": collection_url,
                "orderedItems": items,
                "next": f"{collection_url}?page={page + 1}" if offset + 20 < total else None,
                "prev": f"{collection_url}?page={page - 1}" if page > 1 else None,
            }
        return {
            "@context": ["https://www.w3.org/ns/activitystreams", WRIT_CONTEXT],
            "id": collection_url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{collection_url}?page=1",
        }


def _find_public_series(session, uuid: str):
    return session.query(Novel).filter(
        Novel.uuid == uuid,
        Novel.is_remote == False,
        Novel.is_deleted == False,
        Novel.visibility.in_(["public", "unlisted"]),
    ).first()


def get_series_outbox(uuid: str, page: int | None = None):
    with get_session() as session:
        novel = _find_public_series(session, uuid)
        if not novel:
            return None
        query = session.query(Episode).filter(
            Episode.novel_id == novel.id,
            Episode.is_published == True,
            Episode.is_deleted == False,
        ).order_by(Episode.episode_number)
        total = query.count()
        outbox_url = series_outbox_uri(novel)
        if page is not None:
            offset = (page - 1) * 20
            episodes = query.offset(offset).limit(20).all()
            items = [to_ap_create_episode(e) for e in episodes]
            return {
                "@context": ["https://www.w3.org/ns/activitystreams", WRIT_CONTEXT],
                "id": f"{outbox_url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": outbox_url,
                "orderedItems": items,
                "next": f"{outbox_url}?page={page + 1}" if offset + 20 < total else None,
                "prev": f"{outbox_url}?page={page - 1}" if page > 1 else None,
            }
        return {
            "@context": ["https://www.w3.org/ns/activitystreams", WRIT_CONTEXT],
            "id": outbox_url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{outbox_url}?page=1",
        }


def get_series_episodes(uuid: str, page: int | None = None):
    with get_session() as session:
        novel = _find_public_series(session, uuid)
        if not novel:
            return None
        query = session.query(Episode).filter(
            Episode.novel_id == novel.id,
            Episode.is_published == True,
            Episode.is_deleted == False,
        ).order_by(Episode.episode_number)
        total = query.count()
        collection_url = f"{series_outbox_uri(novel).removesuffix('/outbox')}/episodes"
        if page is not None:
            offset = (page - 1) * 20
            episodes = query.offset(offset).limit(20).all()
            items = [to_ap_episode(e, include_content=False) for e in episodes]
            return {
                "@context": ["https://www.w3.org/ns/activitystreams", WRIT_CONTEXT],
                "id": f"{collection_url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": collection_url,
                "orderedItems": items,
                "next": f"{collection_url}?page={page + 1}" if offset + 20 < total else None,
                "prev": f"{collection_url}?page={page - 1}" if page > 1 else None,
            }
        return {
            "@context": ["https://www.w3.org/ns/activitystreams", WRIT_CONTEXT],
            "id": collection_url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{collection_url}?page=1",
        }


def get_series_followers(uuid: str, page: int | None = None):
    with get_session() as session:
        novel = _find_public_series(session, uuid)
        if not novel:
            return None
        query = session.query(SeriesFollow).filter(SeriesFollow.novel_id == novel.id)
        total = query.count()
        url = series_followers_uri(novel)
        if page is not None:
            offset = (page - 1) * 20
            follows = query.offset(offset).limit(20).all()
            items = [f.user.actor_uri() for f in follows if f.user]
            return {
                "@context": "https://www.w3.org/ns/activitystreams",
                "id": f"{url}?page={page}",
                "type": "OrderedCollectionPage",
                "totalItems": total,
                "partOf": url,
                "orderedItems": items,
            }
        return {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": url,
            "type": "OrderedCollection",
            "totalItems": total,
            "first": f"{url}?page=1",
        }
