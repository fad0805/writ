"""store the signing actor for pending deliveries

시리즈 액터가 보낸 활동은 sender(작성자)와 실제 서명 액터가 다르다.
재시도 워커가 올바른 키를 고를 수 있도록 actor_uri를 보관한다.

Revision ID: 0055
Revises: 0054
Create Date: 2026-12-10
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe, table_exists

revision: str = "0055"
down_revision: str | None = "0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("pending_deliveries"):
        return
    add_column_safe(
        "pending_deliveries",
        sa.Column("actor_uri", sa.String(length=1024), nullable=False, server_default=""),
    )


def downgrade() -> None:
    if not table_exists("pending_deliveries"):
        return
    drop_column_safe("pending_deliveries", "actor_uri")
