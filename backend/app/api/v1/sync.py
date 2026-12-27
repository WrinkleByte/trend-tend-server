# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

import base64
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ValidationError
from sqlalchemy import and_, inspect, literal, or_, select, union_all
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.api.deps import Principal, get_current_principal, verify_owned_reference
from app.core.locations import (
    legacy_location,
    location_problem,
    mirror_legacy,
    resolve_location,
)
from app.db.session import get_db
from app.models.asset import (
    Asset,
    AssetType,
    EquipmentDetails,
    PropertyDetails,
    ServiceDefaults,
    ValuableDetails,
    VehicleDetails,
)
from app.models.attachment import Attachment
from app.models.edit_stamp import accept_client_stamp
from app.models.fuel_log import FuelLog
from app.models.household import HouseholdMembership
from app.models.maintenance_category import MaintenanceCategory
from app.models.maintenance_record import MaintenanceRecord
from app.models.maintenance_schedule import MaintenanceSchedule
from app.models.mixins import utcnow
from app.models.sync_device import SyncDevice
from app.models.trip_log import TripLog
from app.schemas.service_defaults import (
    defaults_from_payload,
    legacy_complete_fields,
    legacy_defaults_for_response,
    vehicle_columns,
)
from app.schemas.sync import (
    AssetSyncData,
    AttachmentSyncData,
    EquipmentDetailsSyncData,
    FuelLogSyncData,
    MaintenanceCategorySyncData,
    MaintenanceRecordSyncData,
    MaintenanceScheduleSyncData,
    PropertyDetailsSyncData,
    ServiceDefaultsSyncData,
    SyncChangeIn,
    SyncChangeOut,
    SyncDeviceRegister,
    SyncDeviceResponse,
    SyncPullRequest,
    SyncPullResponse,
    SyncPushRequest,
    SyncPushResponse,
    SyncPushResult,
    TripLogSyncData,
    ValuableDetailsSyncData,
    VehicleDetailsSyncData,
    server_capabilities,
    unsupported_sync_fields,
)

# entity_type=="asset" 1:1 detail-table lookup, keyed by AssetType -- used by
# both _serialize_row (pull) and _apply_change/_upsert_asset_details (push)
# so the "which side table matches this asset_type" decision lives in one
# place rather than being re-derived at each call site.
_ASSET_DETAIL_MODELS: dict[AssetType, type] = {
    AssetType.VEHICLE: VehicleDetails,
    AssetType.EQUIPMENT: EquipmentDetails,
    AssetType.PROPERTY: PropertyDetails,
    AssetType.HOME_SYSTEM: PropertyDetails,
    AssetType.VALUABLE: ValuableDetails,
}

router = APIRouter(prefix="/sync", tags=["sync"])
logger = logging.getLogger("app.sync")

# Raw SQLAlchemy error text names tables, columns and constraints. That is
# useful in a server log and nobody else's business over the wire, so the
# client gets a fixed string and the detail goes to the log (review S9).
_GENERIC_DB_ERROR_DETAIL = "Could not apply this change."

PAGE_SIZE = 200


@dataclass(frozen=True)
class EntitySyncConfig:
    model: type
    data_model: type[BaseModel]


# The generic sync protocol (docs/architecture.md Section 3) walks this
# registry rather than having bespoke pull/push logic per entity — adding a
# new syncable entity is one line here plus its *SyncData schema, not a new
# endpoint.
SYNC_REGISTRY: dict[str, EntitySyncConfig] = {
    "asset": EntitySyncConfig(Asset, AssetSyncData),
    "maintenance_record": EntitySyncConfig(
        MaintenanceRecord, MaintenanceRecordSyncData
    ),
    "maintenance_schedule": EntitySyncConfig(
        MaintenanceSchedule, MaintenanceScheduleSyncData
    ),
    "fuel_log": EntitySyncConfig(FuelLog, FuelLogSyncData),
    "trip_log": EntitySyncConfig(TripLog, TripLogSyncData),
    "maintenance_category": EntitySyncConfig(
        MaintenanceCategory, MaintenanceCategorySyncData
    ),
    "attachment": EntitySyncConfig(Attachment, AttachmentSyncData),
}

# Every *SyncData schema above is a "full row replace" (see their shared doc
# comment) -- any of these fields present on an incoming change is a client-
# supplied foreign key that needs the same cross-tenant check
# verify_owned_reference gives the REST create endpoints, for both the
# create-new-row and update-existing-row paths in _apply_change below.
# Without this, a client could push a fuel_log/trip_log/maintenance_record/
# maintenance_schedule whose asset_id (or a maintenance_record's
# schedule_id) points at another household's row entirely.
_REFERENCE_FIELDS: dict[str, tuple[type, str]] = {
    "asset_id": (Asset, "Asset"),
    "schedule_id": (MaintenanceSchedule, "Maintenance schedule"),
    "location_asset_id": (Asset, "Location"),
}


def _serialize_row(
    entity_type: str, obj, detail: object | None = None, service_defaults: object | None = None
) -> dict:
    """Explicit field allowlist, not a dynamic walk of every ORM column
    (Vikunja #44's design review) -- reuses each entity's own *SyncData
    schema (the same one push validates incoming changes against) as the
    single source of truth for what this entity's wire shape is, in both
    directions. A column added to a model for some unrelated, internal
    reason no longer automatically becomes visible to every client the
    moment a migration lands; it has to be deliberately added to that
    entity's *SyncData schema first, same as it already does for push.

    [detail] is entity_type=="asset"'s already-fetched 1:1
    VehicleDetails/EquipmentDetails/PropertyDetails row (or None if that
    asset has none yet) -- callers fetch it themselves (batched across a
    whole pull page in pull() below, or singly in _apply_change's conflict
    path) rather than this function querying per-row, since Asset itself
    has no ORM relationship() to these tables to load it automatically."""
    data_model = SYNC_REGISTRY[entity_type].data_model
    base = data_model.model_validate(obj, from_attributes=True).model_dump(mode="json")
    if entity_type == "asset":
        base["vehicle_details"] = None
        base["equipment_details"] = None
        base["property_details"] = None
        base["valuable_details"] = None
        if detail is not None:
            if isinstance(detail, VehicleDetails):
                base["vehicle_details"] = VehicleDetailsSyncData.model_validate(
                    detail, from_attributes=True
                ).model_dump(mode="json")
            elif isinstance(detail, EquipmentDetails):
                base["equipment_details"] = EquipmentDetailsSyncData.model_validate(
                    detail, from_attributes=True
                ).model_dump(mode="json")
            elif isinstance(detail, PropertyDetails):
                base["property_details"] = PropertyDetailsSyncData.model_validate(
                    detail, from_attributes=True
                ).model_dump(mode="json")
            elif isinstance(detail, ValuableDetails):
                base["valuable_details"] = ValuableDetailsSyncData.model_validate(
                    detail, from_attributes=True
                ).model_dump(mode="json")
        # The asset-level defaults go out for every serviced asset type, and a
        # vehicle gets them a second time inside vehicle_details -- outbound
        # compatibility for clients that shipped before this table existed and
        # read the values there. Dropping that mirror is how a lossless storage
        # move becomes, from an old client's point of view, lost data.
        if service_defaults is not None:
            base["service_defaults"] = ServiceDefaultsSyncData.model_validate(
                service_defaults, from_attributes=True
            ).model_dump(mode="json")
            if isinstance(detail, VehicleDetails) and base["vehicle_details"] is not None:
                base["vehicle_details"].update(legacy_defaults_for_response(service_defaults))
    return base


# Columns newer than the oldest clients still in use. On update, each is
# written only when the pushed payload actually carries the key -- see the
# comment at its use in _apply_change, and AssetSyncData.sale_price.
_ADDED_LATER_FIELDS = frozenset({"sale_price", "sale_date", "location_asset_id"})


async def _fetch_asset_detail(db: AsyncSession, asset: Asset) -> object | None:
    """Single-row counterpart to pull()'s batched detail fetch, for
    _apply_change's conflict-response path where only one asset's detail is
    ever needed."""
    model = _ASSET_DETAIL_MODELS.get(asset.asset_type)
    if model is None:
        return None
    result = await db.execute(select(model).where(model.asset_id == asset.id))
    return result.scalar_one_or_none()


async def _fetch_service_defaults(db: AsyncSession, asset_id: uuid.UUID) -> object | None:
    result = await db.execute(select(ServiceDefaults).where(ServiceDefaults.asset_id == asset_id))
    return result.scalar_one_or_none()


async def _upsert_asset_details(
    db: AsyncSession,
    asset_id: uuid.UUID,
    asset_type: AssetType,
    parsed: AssetSyncData,
    device_capabilities: list[str] | None = None,
) -> None:
    """Applies whichever of parsed's nested detail payloads matches
    asset_type onto the 1:1 side table, insert-or-update by asset_id. A
    payload with no matching nested details (e.g. an old client that never
    learns about this feature) is a no-op, not a wipe -- there's nothing
    here to distinguish "client didn't send details" from "client wants to
    clear details" since these tables carry no version of their own, so
    absence just leaves whatever's already there untouched.

    Rows in the OTHER detail tables are always deleted: an asset has one
    type, and a row left over from before a type change (vehicle ->
    equipment) used to be served back to clients as if it still applied.
    PropertyDetails serves both property and home_system, so it stays for
    either of those."""
    keep = _ASSET_DETAIL_MODELS.get(asset_type)
    for other in {
        VehicleDetails,
        EquipmentDetails,
        PropertyDetails,
        ValuableDetails,
    } - {keep}:
        await db.execute(other.__table__.delete().where(other.asset_id == asset_id))

    # Service defaults first and independently of the type sweep below: they belong
    # to the asset, not to its current type, so turning a vehicle into a piece of
    # equipment must not discard specs the household paid attention to entering. It
    # also runs before the early return at the bottom, which exists for payloads
    # that carry no matching detail row.
    # Only a vehicle's own row counts as complete: a vehicle_details object riding along on
    # some other type is left key-presence-aware, so it can never blank specs that type owns.
    defaults = defaults_from_payload(
        parsed.service_defaults,
        parsed.vehicle_details,
        legacy_complete_fields(device_capabilities) if asset_type == AssetType.VEHICLE else (),
    )
    if asset_type == AssetType.VALUABLE:
        # The same rule _write_service_defaults applies on the REST side: a valuable
        # asset has no service_defaults row, because its categories are not
        # spec-driven. Specs sent for one are dropped rather than stored, and a row
        # an earlier build already wrote is removed rather than left orphaned.
        if defaults is not None:
            await db.execute(
                ServiceDefaults.__table__.delete().where(ServiceDefaults.asset_id == asset_id)
            )
    elif defaults is not None:
        existing_defaults = (
            await db.execute(select(ServiceDefaults).where(ServiceDefaults.asset_id == asset_id))
        ).scalar_one_or_none()
        if existing_defaults is None:
            # An all-null legacy row is "nothing saved", not something to store.
            if any(value is not None for value in defaults.values()):
                db.add(ServiceDefaults(asset_id=asset_id, **defaults))
        else:
            for field, value in defaults.items():
                setattr(existing_defaults, field, value)

    if asset_type == AssetType.VEHICLE and parsed.vehicle_details is not None:
        model, data = VehicleDetails, vehicle_columns(parsed.vehicle_details)
    elif asset_type == AssetType.EQUIPMENT and parsed.equipment_details is not None:
        model, data = EquipmentDetails, parsed.equipment_details.model_dump()
        # Apps before fuel_reading_unit leave it out of an otherwise full row. Absent
        # means "this app doesn't know it", not "back to hours", so it is kept as is.
        if "fuel_reading_unit" not in parsed.equipment_details.model_fields_set:
            data.pop("fuel_reading_unit")
    elif (
        asset_type in (AssetType.PROPERTY, AssetType.HOME_SYSTEM)
        and parsed.property_details is not None
    ):
        model, data = PropertyDetails, parsed.property_details.model_dump()
    elif asset_type == AssetType.VALUABLE and parsed.valuable_details is not None:
        model, data = ValuableDetails, parsed.valuable_details.model_dump()
    else:
        return

    existing_detail = (
        await db.execute(select(model).where(model.asset_id == asset_id))
    ).scalar_one_or_none()
    if existing_detail is None:
        db.add(model(asset_id=asset_id, **data))
    else:
        for field, value in data.items():
            setattr(existing_detail, field, value)


def _encode_cursor(updated_at: datetime, entity_id: uuid.UUID) -> str:
    raw = f"{updated_at.isoformat()}|{entity_id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        updated_at_str, id_str = raw.split("|", 1)
        return datetime.fromisoformat(updated_at_str), uuid.UUID(id_str)
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid cursor") from exc


async def _get_active_device(
    db: AsyncSession, principal: Principal, device_id: uuid.UUID
) -> SyncDevice:
    result = await db.execute(
        select(SyncDevice).where(
            SyncDevice.id == device_id,
            SyncDevice.household_id == principal.household_id,
        )
    )
    device = result.scalar_one_or_none()
    if device is None or device.revoked_at is not None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Unknown or revoked sync device")
    return device


@router.post(
    "/devices", response_model=SyncDeviceResponse, status_code=status.HTTP_201_CREATED
)
async def register_device(
    payload: SyncDeviceRegister,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> SyncDevice:
    device = SyncDevice(
        id=uuid.uuid4(),
        household_id=principal.household_id,
        user_id=principal.user_id,
        platform=payload.platform,
        device_name=payload.device_name,
        conflict_resolution_mode=payload.conflict_resolution_mode,
        # Recorded as declared, not validated against this server's own vocabulary: a client
        # that names a capability this build doesn't have is a client on a newer build, and
        # that is worth knowing rather than worth rejecting. server_capabilities() stays
        # derived from this server alone, so a client can never talk itself into a feature
        # (Vikunja #828).
        client_version=payload.client_version,
        capabilities=payload.capabilities,
        capabilities_reported_at=utcnow() if payload.capabilities is not None else None,
    )
    db.add(device)
    await db.commit()
    await db.refresh(device)
    return device


@router.get("/devices", response_model=list[SyncDeviceResponse])
async def list_devices(
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> list[SyncDevice]:
    """Every device paired to this household, revoked ones included.

    Revoked devices are deliberately still listed rather than hidden: "this
    phone was revoked on the 3rd" is the useful answer after losing one, and
    hiding it just makes a user wonder whether the revoke worked.
    """
    result = await db.execute(
        select(SyncDevice)
        .where(SyncDevice.household_id == principal.household_id)
        .order_by(SyncDevice.created_at)
    )
    return list(result.scalars().all())


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_device(
    device_id: uuid.UUID,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Revoke a lost or stolen paired device (Vikunja #36).

    SyncDevice.revoked_at and its enforcement in _get_active_device already
    existed -- what was missing was any way to *set* it, so the check could
    never actually fire. A device is revoked, never deleted: every synced row
    carries updated_by_device_id referencing it, so removing the row would
    orphan that history (and sync pull's own "not my writes" filter depends
    on those ids remaining resolvable).

    Idempotent: revoking an already-revoked device is a no-op rather than an
    error, since the caller's intent is already satisfied.
    """
    result = await db.execute(
        select(SyncDevice).where(
            SyncDevice.id == device_id,
            SyncDevice.household_id == principal.household_id,
        )
    )
    device = result.scalar_one_or_none()
    if device is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Sync device not found")

    if device.revoked_at is None:
        device.revoked_at = utcnow()
        await db.commit()


@router.post("/pull", response_model=SyncPullResponse)
async def pull(
    payload: SyncPullRequest,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> SyncPullResponse:
    device = await _get_active_device(db, principal, payload.device_id)
    cursor = _decode_cursor(payload.cursor) if payload.cursor else None

    selects = []
    for entity_type, config in SYNC_REGISTRY.items():
        model = config.model
        # updated_by_device_id IS DISTINCT FROM excludes this device's own
        # writes (including NULL, i.e. server-originated rows with no
        # device) without the NULL-comparison pitfall of a plain `!=`.
        conditions = [
            model.household_id == principal.household_id,
            model.updated_by_device_id.is_distinct_from(payload.device_id),
        ]
        if cursor is not None:
            cursor_updated_at, cursor_id = cursor
            conditions.append(
                or_(
                    model.updated_at > cursor_updated_at,
                    and_(model.updated_at == cursor_updated_at, model.id > cursor_id),
                )
            )
        selects.append(
            select(
                literal(entity_type).label("entity_type"),
                model.id.label("id"),
                model.version.label("version"),
                model.updated_at.label("updated_at"),
                model.deleted_at.label("deleted_at"),
            ).where(*conditions)
        )

    index_subquery = union_all(*selects).subquery()
    index_stmt = (
        select(index_subquery)
        .order_by(index_subquery.c.updated_at, index_subquery.c.id)
        .limit(PAGE_SIZE + 1)
    )
    index_rows = (await db.execute(index_stmt)).all()

    has_more = len(index_rows) > PAGE_SIZE
    page = index_rows[:PAGE_SIZE]

    ids_by_type: dict[str, list[uuid.UUID]] = {}
    for row in page:
        ids_by_type.setdefault(row.entity_type, []).append(row.id)

    full_rows: dict[tuple[str, uuid.UUID], object] = {}
    for entity_type, ids in ids_by_type.items():
        model = SYNC_REGISTRY[entity_type].model
        result = await db.execute(select(model).where(model.id.in_(ids)))
        for obj in result.scalars().all():
            full_rows[(entity_type, obj.id)] = obj

    # Batched (not per-row) fetch of the 1:1 detail rows for every "asset"
    # in this page, keyed by asset_id -- mirrors full_rows' own batching
    # shape just above rather than querying per-row inside _serialize_row,
    # which would turn a page of 200 assets into 200 extra round trips.
    #
    # Only the table matching each asset's CURRENT type is read. Reading all
    # of them let a row left over from an earlier type win (whichever table
    # came last), and ValuableDetails was missing from the list entirely, so
    # valuables always went out with no details and clients that apply a
    # pull wholesale dropped theirs.
    asset_details_by_id: dict[uuid.UUID, object] = {}
    ids_by_detail_model: dict[type, list[uuid.UUID]] = {}
    for asset_id in ids_by_type.get("asset", []):
        asset = full_rows.get(("asset", asset_id))
        model = (
            _ASSET_DETAIL_MODELS.get(asset.asset_type) if asset is not None else None
        )
        if model is not None:
            ids_by_detail_model.setdefault(model, []).append(asset_id)
    for detail_model, model_ids in ids_by_detail_model.items():
        result = await db.execute(
            select(detail_model).where(detail_model.asset_id.in_(model_ids))
        )
        for detail in result.scalars().all():
            asset_details_by_id[detail.asset_id] = detail

    # Same batching as above, one extra round trip for the whole page rather than
    # one per asset. Keyed by asset_id across every asset type: unlike the detail
    # tables, service_defaults does not depend on which type the asset is now.
    service_defaults_by_id: dict[uuid.UUID, object] = {}
    if ids_by_type.get("asset", []):
        result = await db.execute(
            select(ServiceDefaults).where(ServiceDefaults.asset_id.in_(ids_by_type["asset"]))
        )
        for defaults_row in result.scalars().all():
            service_defaults_by_id[defaults_row.asset_id] = defaults_row

    changes = [
        SyncChangeOut(
            entity_type=row.entity_type,
            id=row.id,
            version=row.version,
            updated_at=row.updated_at,
            deleted=row.deleted_at is not None,
            data=_serialize_row(
                row.entity_type,
                full_rows[(row.entity_type, row.id)],
                detail=asset_details_by_id.get(row.id)
                if row.entity_type == "asset"
                else None,
                service_defaults=service_defaults_by_id.get(row.id)
                if row.entity_type == "asset"
                else None,
            ),
        )
        for row in page
    ]

    if page:
        next_cursor = _encode_cursor(page[-1].updated_at, page[-1].id)
    else:
        next_cursor = payload.cursor

    device.last_sync_cursor = next_cursor
    device.last_sync_at = utcnow()
    await db.commit()

    return SyncPullResponse(
        changes=changes,
        next_cursor=next_cursor,
        has_more=has_more,
        # Advertised on every pull so a client can check it before offering a field the
        # server would drop (Vikunja #828). Derived from the schemas, so it cannot claim
        # more than this build can store.
        server_capabilities=server_capabilities(),
        # What this device last told us, echoed back (Vikunja #828). A client that declared
        # capabilities and gets None back here knows the server lost them; a client that
        # never declared anything sees None and knows it is the legacy half of the pair.
        device_capabilities=device.capabilities,
        device_client_version=device.client_version,
    )


def _store_edit_stamp(row, change: SyncChangeIn) -> None:
    """Keeps the stamp the device sent (Vikunja #198). With none, or one that isn't a
    stamp, the column's onupdate/default makes one from the server's clock -- today's
    behaviour, so an older app is no worse off. Deliberately not set to None here:
    assigning the column at all would stop onupdate from firing."""
    stamp = accept_client_stamp(change.edit_stamp)
    if stamp is not None:
        row.edit_stamp = stamp
        # Even when it equals what's stored: an unchanged attribute is left out of the
        # UPDATE, and onupdate would then replace the device's stamp with the server's.
        if inspect(row).persistent:
            flag_modified(row, "edit_stamp")


async def _credited_user(
    db: AsyncSession, principal: Principal, change: SyncChangeIn
) -> uuid.UUID:
    """Who the edit is credited to (updated_by_user_id): the pushing account, unless the
    change says another member of this household made it -- an edit made on a phone
    without a server and relayed by this one (Vikunja #199). Anyone else is ignored
    rather than rejected: attribution is a label, not access control, and refusing the
    edit would only strand it on the phone. Same membership check as owner_user_id.
    updated_by_device_id stays the pushing device, so the relay is still visible."""
    claimed = change.edited_by_user_id
    if claimed is None or claimed == principal.user_id:
        return principal.user_id
    is_member = (
        await db.execute(
            select(HouseholdMembership.id).where(
                HouseholdMembership.user_id == claimed,
                HouseholdMembership.household_id == principal.household_id,
            )
        )
    ).scalar_one_or_none()
    return claimed if is_member is not None else principal.user_id


async def _apply_change(
    db: AsyncSession,
    principal: Principal,
    device_id: uuid.UUID,
    change: SyncChangeIn,
    device_capabilities: list[str] | None = None,
) -> SyncPushResult:
    config = SYNC_REGISTRY.get(change.entity_type)
    if config is None:
        return SyncPushResult(
            id=change.id,
            status="rejected",
            reason="unknown_entity_type",
            detail=change.entity_type,
        )

    result = await db.execute(
        select(config.model).where(
            config.model.id == change.id,
            config.model.household_id == principal.household_id,
        )
    )
    existing = result.scalar_one_or_none()

    if existing is None:
        # The lookup above is household-scoped, so an id belonging to ANOTHER
        # household also lands here as "not found" -- and the create path
        # below would then attempt an insert on an id that already exists,
        # producing a primary-key violation whose response differs from a
        # clean accept. That difference is a working oracle for "does this
        # UUID exist on this instance", and it used to leak the constraint
        # name along with the answer (review S9).
        #
        # Check globally and reject identically to any other rejected change.
        # attachments.py's upload handler already does exactly this for the
        # same reason; this mirrors it.
        collision = await db.execute(
            select(config.model.id).where(config.model.id == change.id)
        )
        if collision.scalar_one_or_none() is not None:
            return SyncPushResult(
                id=change.id,
                status="rejected",
                reason="id_conflict",
                detail="This id is already in use.",
            )

    if existing is not None and existing.version != change.base_version:
        conflict_detail = (
            await _fetch_asset_detail(db, existing)
            if change.entity_type == "asset"
            else None
        )
        return SyncPushResult(
            id=change.id,
            status="conflict",
            server_version=existing.version,
            server_data=_serialize_row(
                change.entity_type,
                existing,
                detail=conflict_detail,
                service_defaults=await _fetch_service_defaults(db, change.id)
                if change.entity_type == "asset"
                else None,
            ),
            client_data=change.data,
        )

    if change.deleted:
        if existing is None:
            # Created and deleted locally before ever reaching the server —
            # nothing to tombstone, and no other device could have seen it
            # exist in the first place.
            return SyncPushResult(
                id=change.id,
                status="accepted",
                new_version=1,
                server_updated_at=utcnow(),
            )
        try:
            async with db.begin_nested():
                existing.deleted_at = utcnow()
                existing.updated_by_device_id = device_id
                existing.version += 1
                existing.updated_at = utcnow()
                _store_edit_stamp(existing, change)
                await db.flush()
        except SQLAlchemyError:
            logger.exception(
                "sync push failed for %s %s", change.entity_type, change.id
            )
            return SyncPushResult(
                id=change.id,
                status="rejected",
                reason="database_error",
                detail=_GENERIC_DB_ERROR_DETAIL,
            )
        return SyncPushResult(
            id=change.id,
            status="accepted",
            new_version=existing.version,
            server_updated_at=existing.updated_at,
            edit_stamp=existing.edit_stamp,
        )

    try:
        parsed = config.data_model.model_validate(change.data)
    except ValidationError as exc:
        return SyncPushResult(
            id=change.id, status="rejected", reason="validation_error", detail=str(exc)
        )

    for field_name, (ref_model, label) in _REFERENCE_FIELDS.items():
        ref_id = getattr(parsed, field_name, None)
        if ref_id is None:
            continue
        try:
            await verify_owned_reference(db, principal, ref_model, ref_id, label)
        except HTTPException:
            return SyncPushResult(
                id=change.id,
                status="rejected",
                reason="invalid_reference",
                detail=f"{label} not found",
            )

    # asset.owner_user_id is a client-supplied foreign key to `users`, not to
    # a household-scoped table, so verify_owned_reference (which checks
    # household_id on the target row) can't express the check — a user row has
    # no household_id, it has memberships. Same class of cross-tenant risk as
    # Vikunja #32 all the same: without this, a client could hand its asset to
    # a user in someone else's household, leaking that user's id into this
    # household's data and putting the asset under a filter nobody here can
    # select.
    if (
        change.entity_type == "asset"
        and isinstance(parsed, AssetSyncData)
        and parsed.owner_user_id is not None
    ):
        is_member = (
            await db.execute(
                select(HouseholdMembership.id).where(
                    HouseholdMembership.user_id == parsed.owner_user_id,
                    HouseholdMembership.household_id == principal.household_id,
                )
            )
        ).scalar_one_or_none()
        if is_member is None:
            return SyncPushResult(
                id=change.id,
                status="rejected",
                reason="invalid_reference",
                detail="Owner is not a member of this household",
            )

    # property_details.parent_asset_id is a client-supplied foreign key
    # nested inside AssetSyncData rather than a top-level field, so it isn't
    # covered by the _REFERENCE_FIELDS loop above -- same cross-tenant risk
    # as asset_id/schedule_id (Vikunja #32) needs the same explicit check.
    if (
        change.entity_type == "asset"
        and isinstance(parsed, AssetSyncData)
        and parsed.property_details is not None
        and parsed.property_details.parent_asset_id is not None
    ):
        try:
            await verify_owned_reference(
                db,
                principal,
                Asset,
                parsed.property_details.parent_asset_id,
                "Parent asset",
            )
        except HTTPException:
            return SyncPushResult(
                id=change.id,
                status="rejected",
                reason="invalid_reference",
                detail="Parent asset not found",
            )

    # valuable_details.linked_property_asset_id is the same shape of
    # client-supplied nested foreign key as property_details.parent_asset_id
    # above -- same cross-tenant check needed (Vikunja #32).
    if (
        change.entity_type == "asset"
        and isinstance(parsed, AssetSyncData)
        and parsed.valuable_details is not None
        and parsed.valuable_details.linked_property_asset_id is not None
    ):
        try:
            await verify_owned_reference(
                db,
                principal,
                Asset,
                parsed.valuable_details.linked_property_asset_id,
                "Linked property",
            )
        except HTTPException:
            return SyncPushResult(
                id=change.id,
                status="rejected",
                reason="invalid_reference",
                detail="Linked property not found",
            )

    # Where the asset is: a property, not itself or anything inside it. Checked on the
    # value the write ends up with, whether it came as the location or as an older
    # app's parent / linked property (app/core/locations.py).
    if change.entity_type == "asset" and isinstance(parsed, AssetSyncData):
        explicit = ("location_asset_id" in parsed.model_fields_set, parsed.location_asset_id)
        legacy = legacy_location(parsed.asset_type, parsed.property_details, parsed.valuable_details)
        candidate = resolve_location(None, explicit=explicit, legacy=legacy)
        if candidate is not None:
            problem = await location_problem(db, principal.household_id, change.id, candidate)
            if problem is not None:
                return SyncPushResult(
                    id=change.id, status="rejected", reason="invalid_reference", detail=problem
                )

    credited_user = await _credited_user(db, principal, change)

    try:
        # A SAVEPOINT per row, not one giant transaction — an error on one
        # row (e.g. a bad foreign key in its data) rolls back only that
        # row's work, so the rest of the batch still gets processed and
        # committed. See docs/architecture.md Section 3. (Note: a foreign
        # key pointing at a REAL row in another household satisfies the
        # DB's own FK constraint fine — the check above is what actually
        # catches that case; a SQLAlchemyError here is a different kind of
        # bad reference, e.g. a genuinely nonexistent id.)
        async with db.begin_nested():
            # AssetSyncData's vehicle_details/equipment_details/
            # property_details are handled separately below (they don't map
            # onto Asset's own columns) -- excluded here for every entity
            # type uniformly rather than gating on change.entity_type, since
            # exclude=... naming fields a given model doesn't have is a
            # harmless no-op for the other five entity types.
            base_data = parsed.model_dump(
                exclude={
                    "vehicle_details",
                    "equipment_details",
                    "property_details",
                    "valuable_details",
                    "service_defaults",
                    # Attribution is server-authored, never client-supplied.
                    # AttributedSyncData declares it so pull serializes it,
                    # but honouring it on push would let any client credit its
                    # own edits to another household member — full-row
                    # semantics mean whatever arrives here becomes the row.
                    # Set from the authenticated principal just below instead,
                    # exactly like updated_by_device_id.
                    "updated_by_user_id",
                    # Comes on the change envelope, not inside data (see
                    # AttributedSyncData.edit_stamp), and is stored below.
                    "edit_stamp",
                }
            )
            # An app that predates attachment_sync_choice pushes whole rows without
            # sync_to_devices; leave the stored choice alone rather than reset it.
            if base_data.get("sync_to_devices", False) is None:
                base_data.pop("sync_to_devices")
            if change.entity_type == "asset" and isinstance(parsed, AssetSyncData):
                # The location this write ends with: its own field, else an older
                # app's parent / linked property, else where it already was.
                base_data["location_asset_id"] = resolve_location(
                    existing.location_asset_id if existing is not None else None,
                    explicit=("location_asset_id" in parsed.model_fields_set, parsed.location_asset_id),
                    legacy=legacy_location(parsed.asset_type, parsed.property_details, parsed.valuable_details),
                )
            if existing is None:
                row = config.model(
                    id=change.id,
                    household_id=principal.household_id,
                    updated_by_device_id=device_id,
                    updated_by_user_id=credited_user,
                    version=1,
                    **base_data,
                )
                _store_edit_stamp(row, change)
                db.add(row)
                await db.flush()
                new_version, server_updated_at = 1, row.updated_at
                stored_stamp = row.edit_stamp
            else:
                for field, value in base_data.items():
                    # Fields added after clients shipped: an older app
                    # leaves the key out entirely, which must not erase what
                    # a newer one recorded (full-row semantics would
                    # otherwise turn "I don't know this field" into null).
                    if (
                        field in _ADDED_LATER_FIELDS
                        and field not in parsed.model_fields_set
                        # Resolved above from whichever field the app sent.
                        and field != "location_asset_id"
                    ):
                        continue
                    setattr(existing, field, value)
                existing.updated_by_device_id = device_id
                existing.updated_by_user_id = credited_user
                existing.version += 1
                existing.updated_at = utcnow()
                _store_edit_stamp(existing, change)
                await db.flush()
                new_version, server_updated_at = existing.version, existing.updated_at
                stored_stamp = existing.edit_stamp

            if change.entity_type == "asset" and isinstance(parsed, AssetSyncData):
                await _upsert_asset_details(
                    db, change.id, base_data["asset_type"], parsed, device_capabilities
                )
                await mirror_legacy(db, row if existing is None else existing)
                await db.flush()
    except SQLAlchemyError:
        logger.exception("sync push failed for %s %s", change.entity_type, change.id)
        return SyncPushResult(
            id=change.id,
            status="rejected",
            reason="database_error",
            detail=_GENERIC_DB_ERROR_DETAIL,
        )

    return SyncPushResult(
        id=change.id,
        status="accepted",
        new_version=new_version,
        server_updated_at=server_updated_at,
        edit_stamp=stored_stamp,
    )


@router.post("/push", response_model=SyncPushResponse)
async def push(
    payload: SyncPushRequest,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> SyncPushResponse:
    device = await _get_active_device(db, principal, payload.device_id)

    # A push is the cheap place for an app that just upgraded to say so: no second round trip,
    # no new endpoint (Vikunja #828). Absent means "nothing changed" -- a client that omits the
    # key must not wipe what it declared when it paired, the same presence rule every optional
    # field on this branch follows.
    if payload.client_version is not None:
        device.client_version = payload.client_version
    if payload.capabilities is not None:
        device.capabilities = payload.capabilities
    if payload.client_version is not None or payload.capabilities is not None:
        device.capabilities_reported_at = utcnow()

    results = [
        await _apply_change(db, principal, payload.device_id, change, device.capabilities)
        for change in payload.changes
    ]

    # Loudness, not rejection (Vikunja #828). A change the server accepted stays
    # accepted -- an old phone must keep syncing -- but every key in it that had nowhere
    # to go is now named back to the client. Before this, Pydantic dropped those keys in
    # silence and the only way anyone found out was the value being empty on another
    # device. Soft-deletes are skipped: their payload is ignored by design.
    for change, result in zip(payload.changes, results, strict=True):
        if result.status != "accepted" or change.deleted:
            continue
        config = SYNC_REGISTRY.get(change.entity_type)
        if config is not None:
            result.unsupported_fields = unsupported_sync_fields(config.data_model, change.data)

    device.last_sync_at = utcnow()
    await db.commit()

    return SyncPushResponse(results=results)
