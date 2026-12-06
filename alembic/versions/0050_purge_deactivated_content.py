"""purge content of deactivated users

기존에 비활성화된 계정이 남긴 게시글/시리즈를 정리한다.
계정 이전/탈퇴 이후에도 콘텐츠가 남아 검색 등에 노출되던 문제를 막는다.

Revision ID: 0050
Revises: 0049
Create Date: 2026-12-06
"""

import os as _os
import sys as _sys
from collections.abc import Sequence

from sqlalchemy.orm import Session

from alembic import op

_sys.path.insert(0, _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))))
from helpers import table_exists

from app.models import User
from app.utils.user_content import purge_user_content

revision: str = "0050"
down_revision: str | None = "0049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if not table_exists("users"):
        return
    bind = op.get_bind()
    session = Session(bind=bind)
    try:
        user_ids = [
            row[0]
            for row in session.query(User.id).filter(User.is_deactivated == True).all()
        ]
        for user_id in user_ids:
            purge_user_content(session, int(user_id))
        session.commit()
    finally:
        session.close()


def downgrade() -> None:
    # 삭제된 게시글/시리즈는 복구할 수 없다.
    pass
