"""track suspended_at for auto-deleting long-suspended accounts

Revision ID: 0063
Revises: 0062
Create Date: 2026-12-25
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe

revision: str = "0063"
down_revision: str | None = "0062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    add_column_safe("users", sa.Column("suspended_at", sa.DateTime(timezone=True), nullable=True))
    op.execute(
        "UPDATE users SET suspended_at = COALESCE(updated_at, created_at) "
        "WHERE is_suspended = TRUE AND suspended_at IS NULL"
    )


def downgrade() -> None:
    drop_column_safe("users", "suspended_at")
