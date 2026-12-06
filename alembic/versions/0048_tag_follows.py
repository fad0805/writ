"""add hashtag follows

게시글 해시태그(그리고 이후 시리즈 해시태그)를 팔로우해 해당 공개 글을
팔로잉 타임라인에 노출하기 위한 테이블.

Revision ID: 0048
Revises: 0047
Create Date: 2026-12-06
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import index_exists, table_exists

revision: str = "0048"
down_revision: str | None = "0047"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if table_exists("tag_follows"):
        return
    op.create_table(
        "tag_follows",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("tag_id", sa.Integer(), sa.ForeignKey("tags.id"), nullable=False),
        sa.Column("target_type", sa.String(length=16), nullable=False, server_default="post"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("user_id", "tag_id", "target_type", name="uq_tag_follows_user_tag_type"),
    )
    op.create_index(op.f("ix_tag_follows_user_id"), "tag_follows", ["user_id"], unique=False)
    op.create_index(op.f("ix_tag_follows_tag_id"), "tag_follows", ["tag_id"], unique=False)


def downgrade() -> None:
    if not table_exists("tag_follows"):
        return
    for name in ("ix_tag_follows_tag_id", "ix_tag_follows_user_id"):
        if index_exists("tag_follows", name):
            op.drop_index(op.f(name), table_name="tag_follows")
    op.drop_table("tag_follows")
