"""store remote actor creation date from ActivityPub published field

리모트 계정의 실제 가입일(actor `published`)을 로컬 계정 생성 시각과 분리해
보관한다. 로컬 `created_at`은 원격 행이 처음 발견된 시각으로 남아 있으므로
원격 프로필 가입일과 스테일 계정 정리 기준이 섞이지 않는다.

Revision ID: 0061
Revises: 0060
Create Date: 2026-12-15
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

import sqlalchemy as sa

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import add_column_safe, drop_column_safe

revision: str = "0061"
down_revision: str | None = "0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    add_column_safe("users", sa.Column("remote_created_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    drop_column_safe("users", "remote_created_at")
