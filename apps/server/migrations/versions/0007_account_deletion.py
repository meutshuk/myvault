"""add scheduled account deletion

Revision ID: 0007_account_deletion
Revises: 0006_recovery
Create Date: 2026-12-22 00:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_account_deletion"
down_revision: str | None = "0006_recovery"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("deletion_due_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_users_deletion_due_at", "users", ["deletion_due_at"])
    op.create_table(
        "deletion_tokens",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("purpose", sa.String(16), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_deletion_tokens_user_id", "deletion_tokens", ["user_id"])
    op.create_index("ix_deletion_tokens_token_hash", "deletion_tokens", ["token_hash"])


def downgrade() -> None:
    op.drop_table("deletion_tokens")
    op.drop_index("ix_users_deletion_due_at", table_name="users")
    with op.batch_alter_table("users") as batch:
        batch.drop_column("deletion_due_at")
