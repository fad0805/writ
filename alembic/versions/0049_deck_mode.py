"""add deck_mode to users

PC 타임라인을 여러 칼럼으로 볼지(덱 모드) 사용자 설정으로 저장한다.

Revision ID: 0049
Revises: 0048
Create Date: 2026-12-06
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe

revision: str = "0049"
down_revision: str | None = "0048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    add_column_safe(
        "users",
        sa.Column("deck_mode", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    drop_column_safe("users", "deck_mode")
