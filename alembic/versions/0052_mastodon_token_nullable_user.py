"""allow client_credentials access tokens without a user

``client_credentials`` grant tokens are app-only and therefore have no
``user_id``.  The ORM already declares the column nullable, but databases
created from the original OAuth migration still enforce NOT NULL.

Revision ID: 0052
Revises: 0051
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "mastodon_access_tokens"
COLUMN = "user_id"


def _column_nullable() -> bool | None:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return None
    for column in inspector.get_columns(TABLE):
        if column["name"] == COLUMN:
            return bool(column["nullable"])
    return None


def _alter(nullable: bool) -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table(TABLE) as batch_op:
            batch_op.alter_column(
                COLUMN,
                existing_type=sa.Integer(),
                nullable=nullable,
            )
    else:
        op.alter_column(
            TABLE,
            COLUMN,
            existing_type=sa.Integer(),
            nullable=nullable,
        )


def upgrade() -> None:
    if _column_nullable() is False:
        _alter(True)


def downgrade() -> None:
    if _column_nullable() is True:
        # Rows created by the client_credentials grant cannot satisfy NOT NULL.
        op.execute(sa.text(f"DELETE FROM {TABLE} WHERE {COLUMN} IS NULL"))
        _alter(False)
