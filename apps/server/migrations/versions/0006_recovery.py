"""add the recovery kit columns to users

Revision ID: 0006_recovery
Revises: 0005_attachments
Create Date: 2026-12-16 00:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_recovery"
down_revision: str | None = "0005_attachments"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # All four stay NULL until the person makes a recovery key, and are replaced together.
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("recovery_auth_hash", sa.String(255), nullable=True))
        batch.add_column(sa.Column("recovery_wrapped_vault_key", sa.LargeBinary(), nullable=True))
        batch.add_column(sa.Column("recovery_wrapped_nonce", sa.LargeBinary(), nullable=True))
        batch.add_column(
            sa.Column("recovery_created_at", sa.DateTime(timezone=True), nullable=True)
        )


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_column("recovery_created_at")
        batch.drop_column("recovery_wrapped_nonce")
        batch.drop_column("recovery_wrapped_vault_key")
        batch.drop_column("recovery_auth_hash")
