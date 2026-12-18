# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""add sync_to_devices to attachments

Revision ID: e5b1c9d3a7f2
Revises: d4a9c2e7f1b3
Create Date: 2026-12-18

Per-file choice of whether phones get an attachment (owner, 2026-12-18: some PDFs
are enormous). Additive: every existing file stays synced (server default true),
and an app that doesn't know the column keeps working.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e5b1c9d3a7f2"
down_revision: str | None = "d4a9c2e7f1b3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "attachments",
        sa.Column("sync_to_devices", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column("attachments", "sync_to_devices")
