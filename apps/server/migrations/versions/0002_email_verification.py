"""email verification and password hints

Revision ID: 0002_email_verification
Revises: 0001_initial
Create Date: 2026-09-18 00:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_email_verification"
down_revision: str | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "email_verified", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column("users", sa.Column("hint", sa.String(length=255), nullable=True))

    op.create_table(
        "registration_tokens",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_registration_tokens_email", "registration_tokens", ["email"])
    op.create_index(
        "ix_registration_tokens_token_hash", "registration_tokens", ["token_hash"]
    )


def downgrade() -> None:
    op.drop_index("ix_registration_tokens_token_hash", table_name="registration_tokens")
    op.drop_index("ix_registration_tokens_email", table_name="registration_tokens")
    op.drop_table("registration_tokens")
    op.drop_column("users", "hint")
    op.drop_column("users", "email_verified")
