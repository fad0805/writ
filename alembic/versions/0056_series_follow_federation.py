"""add series follow federation fields

원격 WRIT 사용자가 로컬 시리즈를 팔로우할 수 있도록 Follow 활동 ID와
수락 상태를 저장한다.

Revision ID: 0056
Revises: 0055
Create Date: 2026-12-10
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe, index_exists, table_exists

revision: str = "0056"
down_revision: str | None = "0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("series_follows"):
        return
    add_column_safe("series_follows", sa.Column("accepted", sa.Boolean(), nullable=False, server_default="1"))
    add_column_safe("series_follows", sa.Column("ap_activity_id", sa.String(length=1024), nullable=False, server_default=""))
    if not index_exists("series_follows", "ix_series_follows_user_novel"):
        op.execute(sa.text(
            "DELETE FROM series_follows WHERE id NOT IN "
            "(SELECT MIN(id) FROM series_follows GROUP BY user_id, novel_id)"
        ))
        op.create_index("ix_series_follows_user_novel", "series_follows", ["user_id", "novel_id"], unique=True)


def downgrade() -> None:
    if not table_exists("series_follows"):
        return
    if index_exists("series_follows", "ix_series_follows_user_novel"):
        op.drop_index("ix_series_follows_user_novel", table_name="series_follows")
    drop_column_safe("series_follows", "ap_activity_id")
    drop_column_safe("series_follows", "accepted")
