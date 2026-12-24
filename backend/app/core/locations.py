# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Where an asset is: Asset.location_asset_id, a property, and locations nest.

Two older fields said the same thing for one kind of asset each, and apps from before
locations still read and write only those: PropertyDetails.parent_asset_id (a property
inside another) and ValuableDetails.linked_property_asset_id (where a valuable lives).
Every write goes through resolve_location() and then mirror_legacy(), so the location
and the older field never disagree, whichever kind of app made the change.
"""

import uuid

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset import Asset, AssetType, PropertyDetails, ValuableDetails

# Far deeper than any real household (a house, its garage, a shelf in it...); only a
# guard against walking a loop that slipped in some other way.
_MAX_DEPTH = 64


async def location_problem(
    db: AsyncSession,
    household_id: uuid.UUID,
    asset_id: uuid.UUID | None,
    location_id: uuid.UUID,
) -> str | None:
    """Why `location_id` can't be this asset's location, or None if it can: it must be a
    property in the same household, and not the asset itself or anything inside it."""
    if asset_id is not None and location_id == asset_id:
        return "An asset can't be its own location"
    row = (
        await db.execute(
            select(Asset.asset_type, Asset.location_asset_id).where(
                Asset.id == location_id,
                Asset.household_id == household_id,
                Asset.deleted_at.is_(None),
            )
        )
    ).one_or_none()
    if row is None:
        return "Location not found"
    # Home System counts too: households use it for the house itself, and the old
    # valuable "Located at" picker offered both.
    if row.asset_type not in (AssetType.PROPERTY, AssetType.HOME_SYSTEM):
        return "A location must be a property"
    seen: set[uuid.UUID] = set()
    current = row.location_asset_id
    while current is not None and current not in seen and len(seen) < _MAX_DEPTH:
        if current == asset_id:
            return "A property can't be inside a property that is inside it"
        seen.add(current)
        current = (
            await db.execute(select(Asset.location_asset_id).where(Asset.id == current))
        ).scalar_one_or_none()
    return None


def resolve_location(
    current: uuid.UUID | None,
    *,
    explicit: tuple[bool, uuid.UUID | None],
    legacy: tuple[bool, uuid.UUID | None],
) -> uuid.UUID | None:
    """The location after a write. Each argument is (sent, value): the location field
    wins when the writer sent it; otherwise an older app's field (a property's parent, a
    valuable's linked property) when it sent that; otherwise it stays where it was."""
    if explicit[0]:
        return explicit[1]
    if legacy[0]:
        return legacy[1]
    return current


def legacy_location(
    asset_type: str, property_details, valuable_details
) -> tuple[bool, uuid.UUID | None]:
    """(sent, value) of the older field a write carried, for resolve_location."""
    if (
        asset_type in (AssetType.PROPERTY, AssetType.HOME_SYSTEM)
        and property_details is not None
    ):
        return (
            "parent_asset_id" in property_details.model_fields_set,
            property_details.parent_asset_id,
        )
    if asset_type == AssetType.VALUABLE and valuable_details is not None:
        return (
            "linked_property_asset_id" in valuable_details.model_fields_set,
            valuable_details.linked_property_asset_id,
        )
    return (False, None)


async def mirror_legacy(db: AsyncSession, asset: Asset) -> None:
    """Copies the asset's location into the older field its kind has, for older apps.
    An asset saved without details (a property with no address) has no row to hold it,
    so one is made: otherwise an older phone would see the property at no location."""
    if asset.asset_type in (AssetType.PROPERTY, AssetType.HOME_SYSTEM):
        model, field = PropertyDetails, "parent_asset_id"
    elif asset.asset_type == AssetType.VALUABLE:
        model, field = ValuableDetails, "linked_property_asset_id"
    else:
        return
    result = await db.execute(
        update(model)
        .where(model.asset_id == asset.id)
        .values({field: asset.location_asset_id})
    )
    if result.rowcount == 0 and asset.location_asset_id is not None:
        db.add(model(asset_id=asset.id, **{field: asset.location_asset_id}))
