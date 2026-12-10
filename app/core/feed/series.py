"""Outbound federation for WRIT series and episodes."""

import logging

from app.config.settings import SECRET_KEY
from app.core.activitypub import broadcast_to_followers_as
from app.core.threads import spawn
from app.db.database import get_session
from app.models import Episode, Novel, User
from app.utils.crypto import get_private_key
from app.utils.to_ap_series import (
    ensure_series_keypair,
    series_ap_id,
    series_key_id,
    to_ap_create_episode,
    to_ap_create_series,
    to_ap_delete_episode,
    to_ap_delete_series,
    to_ap_update_episode,
    to_ap_update_series,
)

logger = logging.getLogger("writ.feed.series")


def _spawn(
    user_id: int,
    activity: dict,
    private_key: str,
    actor_uri: str,
    key_id: str,
    series_id: int | None = None,
):
    spawn(
        broadcast_to_followers_as,
        user_id,
        activity,
        private_key=private_key,
        actor_uri=actor_uri,
        key_id=key_id,
        series_id=series_id,
    )


def spawn_prepared(
    user_id: int,
    prepared: tuple[dict, str, str, str] | None,
    series_id: int | None = None,
):
    if not prepared:
        return
    activity, private_key, actor_uri, key_id = prepared
    _spawn(user_id, activity, private_key, actor_uri, key_id, series_id=series_id)


def prepare_series_delete(session, novel: Novel) -> tuple[dict, str, str, str] | None:
    if not novel or novel.is_remote or novel.is_deleted or not novel.is_published or novel.visibility == "private":
        return None
    ensure_series_keypair(novel, session)
    if not novel.private_key:
        return None
    return (
        to_ap_delete_series(novel),
        get_private_key(novel, SECRET_KEY),
        series_ap_id(novel),
        series_key_id(novel),
    )


def prepare_episode_delete(session, episode: Episode) -> tuple[dict, str, str, str] | None:
    if not episode or episode.is_remote or episode.is_deleted or not episode.is_published:
        return None
    novel = episode.novel
    if not novel or novel.is_deleted or not novel.is_published or novel.visibility == "private":
        return None
    ensure_series_keypair(novel, session)
    if not novel.private_key:
        return None
    return (
        to_ap_delete_episode(episode),
        get_private_key(novel, SECRET_KEY),
        series_ap_id(novel),
        series_key_id(novel),
    )


def _series_signing(novel: Novel, session):
    ensure_series_keypair(novel, session)
    session.commit()
    session.refresh(novel)
    if not novel.private_key:
        return None
    return {
        "private_key": get_private_key(novel, SECRET_KEY),
        "actor_uri": series_ap_id(novel),
        "key_id": series_key_id(novel),
    }


def _episode_signing(episode: Episode, session):
    return _series_signing(episode.novel, session)


def broadcast_series_create(user_id: int, novel_id: int):
    with get_session() as session:
        novel = session.query(Novel).filter_by(id=novel_id, is_remote=False, is_deleted=False).first()
        if not novel or not novel.is_published or novel.visibility == "private":
            return
        signing = _series_signing(novel, session)
        if not signing:
            return
        activity = to_ap_create_series(novel)
    _spawn(user_id, activity, signing["private_key"], signing["actor_uri"], signing["key_id"], series_id=novel_id)


def broadcast_series_update(user_id: int, novel_id: int):
    with get_session() as session:
        novel = session.query(Novel).filter_by(id=novel_id, is_remote=False, is_deleted=False).first()
        if not novel or not novel.is_published or novel.visibility == "private":
            return
        signing = _series_signing(novel, session)
        if not signing:
            return
        activity = to_ap_update_series(novel)
    _spawn(user_id, activity, signing["private_key"], signing["actor_uri"], signing["key_id"], series_id=novel_id)


def broadcast_series_delete(user_id: int, novel_id: int):
    with get_session() as session:
        novel = session.query(Novel).filter_by(id=novel_id, is_remote=False, is_deleted=False).first()
        if not novel or not novel.private_key:
            return
        signing = _series_signing(novel, session)
        if not signing:
            return
        activity = to_ap_delete_series(novel)
    _spawn(user_id, activity, signing["private_key"], signing["actor_uri"], signing["key_id"], series_id=novel_id)


def broadcast_episode_create(user_id: int, episode_id: int):
    with get_session() as session:
        episode = session.query(Episode).filter_by(id=episode_id, is_remote=False, is_deleted=False).first()
        if not episode or not episode.is_published:
            return
        novel = episode.novel
        if not novel or not novel.is_published or novel.visibility == "private":
            return
        signing = _episode_signing(episode, session)
        if not signing:
            return
        activity = to_ap_create_episode(episode)
    _spawn(user_id, activity, signing["private_key"], signing["actor_uri"], signing["key_id"], series_id=episode.novel_id)


def broadcast_episode_update(user_id: int, episode_id: int):
    with get_session() as session:
        episode = session.query(Episode).filter_by(id=episode_id, is_remote=False, is_deleted=False).first()
        if not episode or not episode.is_published:
            return
        novel = episode.novel
        if not novel or not novel.is_published or novel.visibility == "private":
            return
        signing = _episode_signing(episode, session)
        if not signing:
            return
        activity = to_ap_update_episode(episode)
    _spawn(user_id, activity, signing["private_key"], signing["actor_uri"], signing["key_id"], series_id=episode.novel_id)


def broadcast_episode_delete(user_id: int, episode_id: int):
    with get_session() as session:
        episode = session.query(Episode).filter_by(id=episode_id, is_remote=False, is_deleted=False).first()
        if not episode:
            return
        novel = episode.novel
        if not novel or novel.is_deleted or novel.visibility == "private" or not novel.private_key:
            return
        signing = _episode_signing(episode, session)
        if not signing:
            return
        activity = to_ap_delete_episode(episode)
    _spawn(user_id, activity, signing["private_key"], signing["actor_uri"], signing["key_id"], series_id=episode.novel_id)
