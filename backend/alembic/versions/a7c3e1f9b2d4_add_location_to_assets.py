# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""add location_asset_id to assets

Revision ID: a7c3e1f9b2d4
Revises: e5b1c9d3a7f2
Create Date: 2026-12-23

Locations (owner, 2026-12-23): any asset can be at a property, and properties nest
(a shed at 22 Stagecoach Road). One column on every asset says where it is. It takes
over from two older fields that meant the same thing for one kind of asset each --
property_details.parent_asset_id (a property inside another) and
valuable_details.linked_property_asset_id (where a valuable lives) -- which are copied
in here and kept in step from now on for apps that only know them. Additive.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "a7c3e1f9b2d4"
down_revision: str | None = "e5b1c9d3a7f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "assets",
        sa.Column("location_asset_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("assets.id"), nullable=True),
    )
    op.create_index("ix_assets_location_asset_id", "assets", ["location_asset_id"])
    # assets has FORCE ROW LEVEL SECURITY: without the bypass this UPDATE sees no rows.
    op.execute("SELECT set_config('app.bypass_household_rls', 'on', true)")
    op.execute(
        """
        UPDATE assets SET location_asset_id = d.parent_asset_id
        FROM property_details d
        WHERE d.asset_id = assets.id AND d.parent_asset_id IS NOT NULL
        """
    )
    op.execute(
        """
        UPDATE assets SET location_asset_id = d.linked_property_asset_id
        FROM valuable_details d
        WHERE d.asset_id = assets.id AND d.linked_property_asset_id IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_index("ix_assets_location_asset_id", table_name="assets")
    op.drop_column("assets", "location_asset_id")
