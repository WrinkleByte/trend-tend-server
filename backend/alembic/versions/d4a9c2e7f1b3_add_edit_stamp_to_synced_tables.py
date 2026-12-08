# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""add edit_stamp to synced tables

Revision ID: d4a9c2e7f1b3
Revises: b8e2d4f6a1c3
Create Date: 2026-11-25

When and on which device a synced row was really edited (app/models/edit_stamp.py,
Vikunja #198), so conflicts are settled by edit time rather than by when the server
happened to receive the change. Nullable, no backfill: rows written before this have no
stamp, and clients fall back to updated_at for them, exactly as they do today.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d4a9c2e7f1b3"
down_revision: str | None = "b8e2d4f6a1c3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = (
    "assets",
    "maintenance_records",
    "maintenance_schedules",
    "fuel_logs",
    "trip_logs",
    "maintenance_categories",
    "attachments",
)


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(table, sa.Column("edit_stamp", sa.String(length=64), nullable=True))


def downgrade() -> None:
    for table in _TABLES:
        op.drop_column(table, "edit_stamp")
