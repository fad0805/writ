"""track remote WRIT series capability

WRIT 전용 시리즈/에피소드 객체는 이를 이해하는 인스턴스에만 보낸다.
원격 액터를 해석할 때 writ:supportsSeries 값을 캐시한다.

Revision ID: 0057
Revises: 0056
Create Date: 2026-12-10
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe, table_exists

revision: str = "0057"
down_revision: str | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("users"):
        return
    add_column_safe("users", sa.Column("supports_series", sa.Boolean(), nullable=False, server_default="0"))


def downgrade() -> None:
    if not table_exists("users"):
        return
    drop_column_safe("users", "supports_series")
