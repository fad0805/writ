"""add private user lists

Mastodon/Misskey식 비공개 계정 리스트. 리스트와 멤버십은 서버 로컬 전용이며
ActivityPub으로 연합되지 않는다.

Revision ID: 0058
Revises: 0057
Create Date: 2026-12-11
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import index_exists, table_exists

revision: str = "0058"
down_revision: str | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("user_lists"):
        op.create_table(
            "user_lists",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("title", sa.String(length=100), nullable=False, server_default=""),
            sa.Column("replies_policy", sa.String(length=16), nullable=False, server_default="list"),
            sa.Column("exclusive", sa.Boolean(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_user_lists_user_id", "user_lists", ["user_id"], unique=False)

    if not table_exists("user_list_members"):
        op.create_table(
            "user_list_members",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column(
                "list_id",
                sa.Integer(),
                sa.ForeignKey("user_lists.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("member_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("show_boosts", sa.Boolean(), nullable=False, server_default="1"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint(
                "list_id", "member_id", name="uq_user_list_members_list_member"
            ),
        )
        op.create_index("ix_user_list_members_list_id", "user_list_members", ["list_id"], unique=False)
        op.create_index("ix_user_list_members_member_id", "user_list_members", ["member_id"], unique=False)


def downgrade() -> None:
    if table_exists("user_list_members"):
        for name in ("ix_user_list_members_member_id", "ix_user_list_members_list_id"):
            if index_exists("user_list_members", name):
                op.drop_index(name, table_name="user_list_members")
        op.drop_table("user_list_members")
    if table_exists("user_lists"):
        if index_exists("user_lists", "ix_user_lists_user_id"):
            op.drop_index("ix_user_lists_user_id", table_name="user_lists")
        op.drop_table("user_lists")
