"""add signing keys for series actors

시리즈를 ActivityPub 액터로 노출할 때 사용할 키페어.
기존 시리즈는 액터 최초 조회 시 지연 생성한다.

Revision ID: 0054
Revises: 0053
Create Date: 2026-12-10
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe, table_exists

revision: str = "0054"
down_revision: str | None = "0053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("novels"):
        return
    add_column_safe("novels", sa.Column("private_key", sa.Text(), nullable=True))
    add_column_safe("novels", sa.Column("public_key", sa.Text(), nullable=True))


def downgrade() -> None:
    if not table_exists("novels"):
        return
    drop_column_safe("novels", "public_key")
    drop_column_safe("novels", "private_key")
