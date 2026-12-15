"""add mode, media, and audio fields to episode drafts

만화 모드 초안의 이미지/읽기 방향/페이지 모드와 글·만화 공통 배경음악 URL을
초안에 보존한다. 기존 초안은 글 모드 기본값으로 채워진다.

Revision ID: 0060
Revises: 0059
Create Date: 2026-12-15
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe

revision: str = "0060"
down_revision: str | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    add_column_safe("episode_drafts", sa.Column("view_mode", sa.String(length=16), nullable=True, server_default="text"))
    add_column_safe("episode_drafts", sa.Column("comic_view_mode", sa.String(length=16), nullable=True, server_default="paged"))
    add_column_safe("episode_drafts", sa.Column("image_urls", sa.JSON(), nullable=True))
    add_column_safe("episode_drafts", sa.Column("reading_direction", sa.String(length=8), nullable=True, server_default="ltr"))
    add_column_safe("episode_drafts", sa.Column("page_mode", sa.Boolean(), nullable=True, server_default="0"))
    add_column_safe("episode_drafts", sa.Column("audio_url", sa.String(length=512), nullable=True, server_default=""))


def downgrade() -> None:
    from helpers import drop_column_safe

    for col in ("audio_url", "page_mode", "reading_direction", "image_urls", "comic_view_mode", "view_mode"):
        drop_column_safe("episode_drafts", col)
