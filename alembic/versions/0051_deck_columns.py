"""add deck_columns to users

사용자별 덱 모드 칼럼 구성/순서를 서버에 저장한다.

Revision ID: 0051
Revises: 0050
Create Date: 2026-12-07
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe

revision: str = "0051"
down_revision: str | None = "0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    add_column_safe("users", sa.Column("deck_columns", sa.JSON()))


def downgrade() -> None:
    drop_column_safe("users", "deck_columns")
