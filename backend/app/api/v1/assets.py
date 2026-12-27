# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    Principal,
    get_current_principal,
    household_scoped_query,
    verify_owned_reference,
)
from app.core.locations import (
    legacy_location,
    location_problem,
    mirror_legacy,
    resolve_location,
)
from app.db.session import get_db
from app.models.asset import (
    Asset,
    EquipmentDetails,
    PropertyDetails,
    ServiceDefaults,
    ValuableDetails,
    VehicleDetails,
)
from app.models.attachment import Attachment
from app.models.household import HouseholdMembership
from app.models.mixins import utcnow
from app.schemas.asset import AssetCreate, AssetResponse, AssetUpdate
from app.schemas.service_defaults import (
    defaults_from_payload,
    legacy_defaults_for_response,
    vehicle_columns,
)

router = APIRouter(prefix="/assets", tags=["assets"])


def _row_to_dict(row) -> dict | None:
    if row is None:
        return None
    return {c.name: getattr(row, c.name) for c in row.__table__.columns if c.name != "asset_id"}


async def _load_details(db: AsyncSession, asset: Asset) -> dict:
    extra: dict = {}
    if asset.asset_type == "vehicle":
        result = await db.execute(select(VehicleDetails).where(VehicleDetails.asset_id == asset.id))
        extra["vehicle_details"] = _row_to_dict(result.scalar_one_or_none())
    elif asset.asset_type == "equipment":
        result = await db.execute(select(EquipmentDetails).where(EquipmentDetails.asset_id == asset.id))
        extra["equipment_details"] = _row_to_dict(result.scalar_one_or_none())
    elif asset.asset_type in ("property", "home_system"):
        result = await db.execute(select(PropertyDetails).where(PropertyDetails.asset_id == asset.id))
        extra["property_details"] = _row_to_dict(result.scalar_one_or_none())
    elif asset.asset_type == "valuable":
        result = await db.execute(select(ValuableDetails).where(ValuableDetails.asset_id == asset.id))
        extra["valuable_details"] = _row_to_dict(result.scalar_one_or_none())

    # Remembered service specs ride along for every serviced asset type -- that is
    # the point of the new table -- and a vehicle additionally gets them re-emitted
    # inside vehicle_details. That second half is not decoration: an app shipped
    # before this table exists reads vehicle_details.default_oil_viscosity, and
    # serving the value only under the new key reads to it as "no saved specs".
    # From that client's side the data would simply be gone.
    result = await db.execute(select(ServiceDefaults).where(ServiceDefaults.asset_id == asset.id))
    defaults = result.scalar_one_or_none()
    extra["service_defaults"] = _row_to_dict(defaults)
    if asset.asset_type == "vehicle" and defaults is not None:
        if extra["vehicle_details"] is None:
            extra["vehicle_details"] = {}
        extra["vehicle_details"].update(legacy_defaults_for_response(defaults))
    return extra


def _to_response(asset: Asset, details: dict) -> AssetResponse:
    return AssetResponse.model_validate({**asset.__dict__, **details})


async def _write_service_defaults(
    db: AsyncSession, asset: Asset, payload: AssetCreate | AssetUpdate
) -> None:
    """Write the payload's remembered specs into service_defaults, from either shape.

    Only fields the client actually sent are written (see defaults_from_payload): an app
    that knows nine of the twenty-five must not clear the other sixteen because the user
    renamed the asset. A payload with no service-default intent at all is a no-op, not a
    wipe -- the rule _upsert_asset_details already applies to the detail tables.

    `valuable` assets have no row at all: their categories (repair, replacement,
    appraisal) are not spec-driven, so there is nothing a default could prefill and
    nothing a cart would search for. Sending specs for one is dropped here rather than
    stored -- which is what ServiceDefaultsIn's docstring promises -- and a row an
    earlier build already wrote gets removed instead of left orphaned behind the asset.
    """
    values = defaults_from_payload(payload.service_defaults, payload.vehicle_details)
    if asset.asset_type == "valuable":
        if values is not None:
            await db.execute(delete(ServiceDefaults).where(ServiceDefaults.asset_id == asset.id))
        return
    if values is None:
        return
    existing = (
        await db.execute(select(ServiceDefaults).where(ServiceDefaults.asset_id == asset.id))
    ).scalar_one_or_none()
    if existing is None:
        db.add(ServiceDefaults(asset_id=asset.id, **values))
    else:
        for field, value in values.items():
            setattr(existing, field, value)


async def _verify_owner_is_a_member(
    db: AsyncSession, principal: Principal, owner_user_id: uuid.UUID | None
) -> None:
    """owner_user_id is a client-supplied foreign key into `users`, which has
    no household_id of its own, so verify_owned_reference can't express this
    check — membership is what scopes a user to a household. Without it a
    client could assign its asset to someone in another household entirely.
    Mirrors the same check on the sync push path (sync.py's _apply_change).
    """
    if owner_user_id is None:
        return
    membership = (
        await db.execute(
            select(HouseholdMembership.id).where(
                HouseholdMembership.user_id == owner_user_id,
                HouseholdMembership.household_id == principal.household_id,
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Owner is not a member of this household")


@router.get("", response_model=list[AssetResponse])
async def list_assets(
    mine_only: bool = False,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> list[AssetResponse]:
    """`mine_only` is a *view filter*, not access control — every member can
    still read every asset in the household, and omitting the flag returns
    them all. Unowned assets are deliberately included either way: an asset
    nobody has claimed shouldn't vanish for everyone (see Asset.owner_user_id).
    """
    query = household_scoped_query(Asset, principal)
    if mine_only:
        query = query.where(
            (Asset.owner_user_id == principal.user_id) | (Asset.owner_user_id.is_(None))
        )
    result = await db.execute(query.order_by(Asset.name))
    assets = result.scalars().all()
    responses = []
    for asset in assets:
        details = await _load_details(db, asset)
        responses.append(_to_response(asset, details))
    return responses


@router.post("", response_model=AssetResponse, status_code=status.HTTP_201_CREATED)
async def create_asset(
    payload: AssetCreate,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> AssetResponse:
    await _verify_owner_is_a_member(db, principal, payload.owner_user_id)
    new_id = uuid.uuid4()
    location = await _checked_location(db, principal, new_id, None, payload)
    asset = Asset(
        id=new_id,
        location_asset_id=location,
        household_id=principal.household_id,
        asset_type=payload.asset_type,
        name=payload.name,
        notes=payload.notes,
        purchase_date=payload.purchase_date,
        purchase_cost=payload.purchase_cost,
        sale_price=payload.sale_price,
        sale_date=payload.sale_date,
        owner_user_id=payload.owner_user_id,
        updated_by_device_id=principal.device_id,
        updated_by_user_id=principal.user_id,
    )
    db.add(asset)
    await db.flush()

    await _write_service_defaults(db, asset, payload)
    if payload.vehicle_details:
        db.add(VehicleDetails(asset_id=asset.id, **vehicle_columns(payload.vehicle_details)))
    if payload.equipment_details:
        db.add(EquipmentDetails(asset_id=asset.id, **payload.equipment_details.model_dump()))
    if payload.property_details:
        db.add(PropertyDetails(asset_id=asset.id, **payload.property_details.model_dump()))
    if payload.valuable_details:
        if payload.valuable_details.linked_property_asset_id is not None:
            await verify_owned_reference(
                db, principal, Asset, payload.valuable_details.linked_property_asset_id, "Linked property"
            )
        db.add(ValuableDetails(asset_id=asset.id, **payload.valuable_details.model_dump()))
    await db.flush()
    await mirror_legacy(db, asset)

    await db.commit()
    await db.refresh(asset)
    details = await _load_details(db, asset)
    return _to_response(asset, details)


async def _checked_location(
    db: AsyncSession, principal: Principal, asset_id: uuid.UUID, current: uuid.UUID | None, payload
) -> uuid.UUID | None:
    """The location this write leaves the asset at (its own field, else an older web
    app's parent / linked property, else unchanged), after checking it's a property in
    this household and not the asset itself or inside it."""
    asset_type = getattr(payload, "asset_type", None)
    if asset_type is None:
        asset_type = (await db.execute(select(Asset.asset_type).where(Asset.id == asset_id))).scalar_one()
    location = resolve_location(
        current,
        explicit=("location_asset_id" in payload.model_fields_set, payload.location_asset_id),
        legacy=legacy_location(asset_type, payload.property_details, payload.valuable_details),
    )
    if location is not None and location != current:
        problem = await location_problem(db, principal.household_id, asset_id, location)
        if problem is not None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, problem)
    return location


async def _get_owned_asset(db: AsyncSession, principal: Principal, asset_id: uuid.UUID) -> Asset:
    result = await db.execute(household_scoped_query(Asset, principal).where(Asset.id == asset_id))
    asset = result.scalar_one_or_none()
    if asset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Asset not found")
    return asset


@router.get("/{asset_id}", response_model=AssetResponse)
async def get_asset(
    asset_id: uuid.UUID,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> AssetResponse:
    asset = await _get_owned_asset(db, principal, asset_id)
    details = await _load_details(db, asset)
    return _to_response(asset, details)


@router.patch("/{asset_id}", response_model=AssetResponse)
async def update_asset(
    asset_id: uuid.UUID,
    payload: AssetUpdate,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> AssetResponse:
    asset = await _get_owned_asset(db, principal, asset_id)
    await _verify_owner_is_a_member(db, principal, payload.owner_user_id)
    asset.location_asset_id = await _checked_location(db, principal, asset.id, asset.location_asset_id, payload)

    for field in ("name", "notes", "status", "purchase_date", "purchase_cost", "owner_user_id"):
        value = getattr(payload, field)
        if value is not None:
            setattr(asset, field, value)
    # Clearable: an explicit null clears, an absent key leaves it alone.
    for field in ("sale_price", "sale_date"):
        if field in payload.model_fields_set:
            setattr(asset, field, getattr(payload, field))
    asset.updated_by_device_id = principal.device_id
    asset.updated_by_user_id = principal.user_id
    asset.version += 1
    asset.updated_at = utcnow()

    await _write_service_defaults(db, asset, payload)
    if payload.vehicle_details:
        await db.execute(
            VehicleDetails.__table__.delete().where(VehicleDetails.asset_id == asset.id)
        )
        db.add(VehicleDetails(asset_id=asset.id, **vehicle_columns(payload.vehicle_details)))
    if payload.equipment_details:
        equipment = payload.equipment_details.model_dump()
        if "fuel_reading_unit" not in payload.equipment_details.model_fields_set:
            # A caller that doesn't know this field (a script, an older web build in a
            # browser tab) keeps the stored choice rather than resetting it to hours.
            equipment["fuel_reading_unit"] = (
                await db.execute(
                    select(EquipmentDetails.fuel_reading_unit).where(EquipmentDetails.asset_id == asset.id)
                )
            ).scalar_one_or_none()
        await db.execute(
            EquipmentDetails.__table__.delete().where(EquipmentDetails.asset_id == asset.id)
        )
        db.add(EquipmentDetails(asset_id=asset.id, **equipment))
    if payload.property_details:
        await db.execute(
            PropertyDetails.__table__.delete().where(PropertyDetails.asset_id == asset.id)
        )
        db.add(PropertyDetails(asset_id=asset.id, **payload.property_details.model_dump()))
    if payload.valuable_details:
        if payload.valuable_details.linked_property_asset_id is not None:
            await verify_owned_reference(
                db, principal, Asset, payload.valuable_details.linked_property_asset_id, "Linked property"
            )
        await db.execute(
            ValuableDetails.__table__.delete().where(ValuableDetails.asset_id == asset.id)
        )
        db.add(ValuableDetails(asset_id=asset.id, **payload.valuable_details.model_dump()))
    await db.flush()
    await mirror_legacy(db, asset)

    await db.commit()
    await db.refresh(asset)
    details = await _load_details(db, asset)
    return _to_response(asset, details)


@router.delete("/{asset_id}/photo", status_code=status.HTTP_204_NO_CONTENT)
async def remove_asset_photo(
    asset_id: uuid.UUID,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> None:
    asset = await _get_owned_asset(db, principal, asset_id)
    photo_attachment_id = asset.photo_attachment_id
    if photo_attachment_id is None:
        return
    asset.photo_attachment_id = None
    asset.updated_by_device_id = principal.device_id
    asset.updated_by_user_id = principal.user_id
    asset.version += 1
    asset.updated_at = utcnow()

    # Same soft-delete-metadata-only tradeoff as attachments.delete_attachment
    # -- the blob is left in place rather than adding cascade-delete logic.
    result = await db.execute(select(Attachment).where(Attachment.id == photo_attachment_id))
    attachment = result.scalar_one_or_none()
    if attachment is not None:
        attachment.deleted_at = utcnow()
        attachment.updated_by_device_id = principal.device_id
        attachment.updated_by_user_id = principal.user_id
        attachment.version += 1

    await db.commit()


@router.delete("/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_asset(
    asset_id: uuid.UUID,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> None:
    asset = await _get_owned_asset(db, principal, asset_id)
    asset.deleted_at = utcnow()
    asset.updated_by_device_id = principal.device_id
    asset.updated_by_user_id = principal.user_id
    asset.version += 1
    await db.commit()
