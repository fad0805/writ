"""add media asset dedupe table

업로드 파일의 원본 바이트 sha256 -> 저장소 키/URL 매핑. 같은 파일을 다시
업로드하면 기존 URL을 재사용한다. 미참조 파일 삭제 시 이 행도 함께 지운다.

Revision ID: 0059
Revises: 0058
Create Date: 2026-12-15
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import index_exists, table_exists

revision: str = "0059"
down_revision: str | None = "0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("media_assets"):
        op.create_table(
            "media_assets",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("sha256", sa.String(length=64), nullable=False),
            sa.Column("storage_key", sa.String(length=512), nullable=False),
            sa.Column("url", sa.String(length=512), nullable=False),
            sa.Column("media_type", sa.String(length=16), nullable=False, server_default="image"),
            sa.Column("size", sa.Integer(), nullable=True, server_default="0"),
            sa.Column("content_type", sa.String(length=128), nullable=True, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_media_assets_sha256", "media_assets", ["sha256"], unique=True)
        op.create_index("ix_media_assets_storage_key", "media_assets", ["storage_key"], unique=False)
    else:
        if not index_exists("media_assets", "ix_media_assets_sha256"):
            op.create_index("ix_media_assets_sha256", "media_assets", ["sha256"], unique=True)
        if not index_exists("media_assets", "ix_media_assets_storage_key"):
            op.create_index("ix_media_assets_storage_key", "media_assets", ["storage_key"], unique=False)


def downgrade() -> None:
    if table_exists("media_assets"):
        op.drop_table("media_assets")
