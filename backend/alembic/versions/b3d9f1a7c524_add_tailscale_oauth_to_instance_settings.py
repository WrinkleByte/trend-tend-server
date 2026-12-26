# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""add tailscale oauth credential to instance_settings (Vikunja #216)

Revision ID: b3d9f1a7c524
Revises: e5b1c9d3a7f2
"""

import sqlalchemy as sa

from alembic import op

revision: str = "b3d9f1a7c524"
down_revision: str | None = "e5b1c9d3a7f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("instance_settings", sa.Column("tailscale_oauth_client_id", sa.String(255), nullable=True))
    op.add_column("instance_settings", sa.Column("tailscale_oauth_client_secret", sa.String(255), nullable=True))


def downgrade() -> None:
    op.drop_column("instance_settings", "tailscale_oauth_client_secret")
    op.drop_column("instance_settings", "tailscale_oauth_client_id")
