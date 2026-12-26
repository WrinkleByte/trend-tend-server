# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Encrypt the secrets kept in instance_settings (Vikunja #216)

The SMTP password and the Tailscale OAuth secret were stored as plain text.
They become text columns holding "enc:v1:..." values (app/core/secret_box.py),
and any value already there is encrypted now.

Revision ID: c4e8a2d6f1b3
Revises: b3d9f1a7c524
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op
from app.core import secret_box

revision: str = "c4e8a2d6f1b3"
down_revision: str | None = "b3d9f1a7c524"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = ("smtp_password", "tailscale_oauth_client_secret")


def _rewrite(change) -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text(f"SELECT id, {', '.join(COLUMNS)} FROM instance_settings")).mappings().all()
    for row in rows:
        values = {c: change(row[c]) for c in COLUMNS}
        if any(values[c] != row[c] for c in COLUMNS):
            sets = ", ".join(f"{c} = :{c}" for c in COLUMNS)
            conn.execute(sa.text(f"UPDATE instance_settings SET {sets} WHERE id = :id"), {**values, "id": row["id"]})


def upgrade() -> None:
    for column in COLUMNS:
        op.alter_column("instance_settings", column, type_=sa.Text(), existing_nullable=True)
    _rewrite(lambda v: v if v is None or v.startswith(secret_box.PREFIX) else secret_box.encrypt(v))


def downgrade() -> None:
    _rewrite(lambda v: None if v is None else secret_box.decrypt(v))
    for column in COLUMNS:
        op.alter_column("instance_settings", column, type_=sa.String(255), existing_nullable=True)
