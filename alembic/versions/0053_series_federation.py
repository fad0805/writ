"""add ActivityPub fields to novels and episodes

WRIT 인스턴스끼리 시리즈/에피소드를 연합하기 위한 최소 필드.
로컬 객체는 is_remote=False, 원격 객체는 ap_id/remote_url/is_remote를 가진다.

Revision ID: 0053
Revises: 0052
Create Date: 2026-12-10
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe, index_exists, table_exists

revision: str = "0053"
down_revision: str | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _add_columns(table: str) -> None:
    add_column_safe(table, sa.Column("ap_id", sa.String(length=1024), nullable=True))
    add_column_safe(table, sa.Column("remote_url", sa.String(length=1024), nullable=False, server_default=""))
    add_column_safe(table, sa.Column("is_remote", sa.Boolean(), nullable=False, server_default="0"))
    add_column_safe(table, sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default="0"))
    add_column_safe(table, sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=True))


def upgrade() -> None:
    for table in ("novels", "episodes"):
        if not table_exists(table):
            continue
        _add_columns(table)
        index_name = f"ix_{table}_ap_id"
        if not index_exists(table, index_name):
            op.create_index(index_name, table, ["ap_id"], unique=True)


def downgrade() -> None:
    for table in ("episodes", "novels"):
        if not table_exists(table):
            continue
        index_name = f"ix_{table}_ap_id"
        if index_exists(table, index_name):
            op.drop_index(index_name, table_name=table)
        for column in ("fetched_at", "is_deleted", "is_remote", "remote_url", "ap_id"):
            drop_column_safe(table, column)
