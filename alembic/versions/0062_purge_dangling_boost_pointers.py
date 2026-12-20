"""purge dangling boost pointers whose original post is deleted or missing

Revision ID: 0062
Revises: 0061
Create Date: 2026-12-20
"""

from alembic import op

revision = "0062"
down_revision = "0061"
branch_labels = None
depends_on = None

_DANGLING_POINTER_IDS = """
    SELECT p.id FROM posts p
    LEFT JOIN posts o ON p.boost_of_id = o.id
    WHERE p.boost_of_id IS NOT NULL
      AND (o.id IS NULL OR o.is_deleted = TRUE)
"""


def upgrade() -> None:
    # Clean up interactions attached to dangling boost pointer rows first.
    for table in ("likes", "bookmarks", "votes", "notifications", "boosts"):
        op.execute(f"DELETE FROM {table} WHERE post_id IN ({_DANGLING_POINTER_IDS})")
    op.execute(
        f"DELETE FROM reports WHERE target_type = 'post' AND target_id IN ({_DANGLING_POINTER_IDS})"
    )
    # Other posts must not reference rows that are about to disappear.
    op.execute(
        f"UPDATE posts SET in_reply_to_id = NULL WHERE in_reply_to_id IN ({_DANGLING_POINTER_IDS})"
    )
    op.execute(
        f"UPDATE posts SET quote_of_id = NULL, quote_of_ap_id = '' WHERE quote_of_id IN ({_DANGLING_POINTER_IDS})"
    )
    op.execute(
        f"DELETE FROM posts WHERE id IN ({_DANGLING_POINTER_IDS})"
    )


def downgrade() -> None:
    # Deleted dangling pointers are intentionally not restored.
    pass
