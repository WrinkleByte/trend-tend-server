# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

import hashlib
import io
import json
import uuid
import zipfile
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile, status
from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Integer,
    Numeric,
    String,
    Text,
    func,
    select,
    update,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_current_principal, household_scoped_query
from app.db.session import get_db
from app.models.asset import (
    Asset,
    AssetAttachment,
    EquipmentDetails,
    PropertyDetails,
    ServiceDefaults,
    ValuableDetails,
    VehicleDetails,
)
from app.models.attachment import Attachment, StorageBackendType
from app.models.fuel_log import FuelLog, FuelLogAttachment
from app.models.household import Household, HouseholdRole
from app.models.maintenance_category import MaintenanceCategory
from app.models.maintenance_record import MaintenanceRecord, RecordAttachment
from app.models.maintenance_schedule import MaintenanceSchedule
from app.models.trip_log import TripLog, TripLogAttachment
from app.schemas.household import HouseholdSettingsUpdate
from app.schemas.import_restore import RestoreConflict, RestoreSummary
from app.schemas.service_defaults import (
    SERVICE_DEFAULT_FIELDS,
    VEHICLE_WIRE_DEFAULT_FIELDS,
)
from app.storage.base import StorageBackend
from app.storage.factory import get_storage_backend

router = APIRouter(prefix="/import", tags=["import"])

# Columns a restore deliberately does not carry over from a backup, and why. Everything
# else in a restored table is copied from the backup row by _columns(), so a column added
# later comes back without anyone remembering to list it here -- and
# tests/test_backup_round_trip.py fails if a new column doesn't survive export + restore
# and isn't named below.
NOT_RESTORED: dict[str, str] = {
    "id": "every restored row gets a fresh id, so a restore can never collide with data already anywhere",
    "household_id": "rows belong to the household being restored into",
    "version": "a restored row is new to sync, so it starts at 1",
    "edit_stamp": "sync's last-write-wins stamp: a restored row is a new edit, so it gets a fresh one",
    "updated_by_device_id": "a device of the backup's household means nothing in this one",
    "updated_by_user_id": "a user of the backup's household means nothing in this one",
    "owner_user_id": "a user of the backup's household means nothing in this one",
    "performed_by_user_id": "a user of the backup's household means nothing in this one",
    "storage_backend": "files go to this server's own storage",
    "storage_key": "files go to this server's own storage, under a new key",
    "thumbnail_storage_key": "points into the original server's storage; thumbnails are made again",
    "sha256": "recomputed from the restored bytes, which also proves they arrived intact",
    "size_bytes": "recomputed from the restored bytes",
}

# References between restored rows: never copied as-is, always looked up in the id map of
# the table they point at (or patched in once that row exists).
_REMAPPED = {
    "asset_id",
    "parent_asset_id",
    "linked_property_asset_id",
    "schedule_id",
    "last_completed_record_id",
    "photo_attachment_id",
    "location_asset_id",
}


def _parse_date(value: Any) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value)[:10])


def _parse_datetime(value: Any) -> datetime:
    parsed = (
        value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    )
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _coerce(column, value: Any) -> Any:
    """A backup value (JSON: strings, numbers, booleans) as the column's Python type.

    Phones write numbers as JSON numbers and the web writes decimals as strings, so this
    reads either."""
    if value is None:
        return None
    kind = column.type
    if isinstance(kind, DateTime):
        return _parse_datetime(value)
    if isinstance(kind, Date):
        return _parse_date(value)
    if isinstance(kind, Numeric):
        return Decimal(str(value))
    if isinstance(kind, Boolean):
        return bool(value)
    if isinstance(kind, Integer):
        return int(Decimal(str(value)))
    if isinstance(kind, (String, Text)) and not isinstance(value, str):
        return str(value)
    return value


def _columns(model, row: dict | None, **fixed: Any) -> dict[str, Any]:
    """Keyword arguments for `model` from a backup row: every column the row carries,
    except ids, references and NOT_RESTORED, plus `fixed` (the new ids and references).

    A column the row doesn't mention is left to the model's default: a backup written by
    an older app has no such field, which is not the same as the user clearing it."""
    kwargs: dict[str, Any] = {}
    for column in model.__table__.columns:
        name = column.name
        if name in NOT_RESTORED or name in _REMAPPED or name in fixed:
            continue
        if row is not None and name in row:
            kwargs[name] = _coerce(column, row[name])
    kwargs.update(fixed)
    return kwargs


def _service_defaults_from_row(row: dict) -> dict[str, Any] | None:
    """Remembered service specs carried by an export row, from either shape.

    This is the case where silence is indistinguishable from a wipe. A backup written
    before `service_defaults` existed carries the specs inside `vehicle_details`; one
    written after carries its own key. Reading only the new key means restoring an old
    backup -- which is exactly what a household does when a device dies -- quietly drops
    every saved oil spec, filter part number and brand, and the user finds out months
    later. So: new key first, legacy vehicle fields for whatever it left open, and a row
    written only if the backup actually carried at least one field.

    Fields the backup does not contain stay unset rather than null-written: absence in a
    backup means "that app version had no such field", not "the user cleared it".

    The legacy half reads the vehicle wire set, not just the fourteen columns that predate
    this table. The three brand fields were added on the mobile side while the server still
    kept specs inside vehicle_details, so a backup written by that build carries
    default_motor_oil_brand, default_oil_filter_brand and default_air_filter_brand in
    vehicle_details too. Reading only the pre-brand twelve-plus-two list restores such a
    backup with the oil and the filter part number intact and every brand quietly gone --
    the exact shape of loss this function exists to prevent.
    """
    out: dict[str, Any] = {}
    exported = row.get("service_defaults")
    if isinstance(exported, dict):
        for field in SERVICE_DEFAULT_FIELDS:
            if field in exported:
                out[field] = exported[field]
    vehicle = row.get("vehicle_details")
    if isinstance(vehicle, dict):
        for field in VEHICLE_WIRE_DEFAULT_FIELDS:
            if field in vehicle:
                out.setdefault(field, vehicle[field])
    return out or None


async def _existing_counts(db: AsyncSession, principal: Principal) -> dict[str, int]:
    counts = {}
    for label, model in (
        ("existing_assets", Asset),
        ("existing_fuel_logs", FuelLog),
        ("existing_maintenance_records", MaintenanceRecord),
        ("existing_maintenance_schedules", MaintenanceSchedule),
    ):
        result = await db.execute(
            select(func.count()).select_from(
                household_scoped_query(model, principal).subquery()
            )
        )
        counts[label] = result.scalar_one()
    return counts


def _ids(rows: list[dict]) -> dict[str, uuid.UUID]:
    return {row["id"]: uuid.uuid4() for row in rows}


@router.post(
    "/restore", response_model=RestoreSummary, status_code=status.HTTP_201_CREATED
)
async def restore_backup(
    file: UploadFile,
    force: bool = Form(False),
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage_backend),
) -> RestoreSummary:
    """Seeds the caller's household from a backup zip produced by any
    platform's export feature (JSON + an attachments/ folder, each file
    named <attachment id>.<ext> -- see AttachmentExportRow's doc comment in
    the mobile shared module for why). Every restored row gets a freshly
    generated id; nothing from the backup's own ids/household_id is reused,
    so this can never collide with data that already exists anywhere --
    deliberately a "seed a blank slate" operation, not a merge. Blocked by
    default if the household already has any data (see RestoreConflict);
    force=true overrides that, for the "wipe and reseed" case.

    Everything a backup carries comes back: assets with every detail table and their
    remembered service specs, service records, reminders, fill-ups, trips, custom
    service types, the household's settings (for an owner), and every file -- profile
    photos, Library documents and the photos on records, fill-ups and trips -- byte for
    byte. Only what NOT_RESTORED lists is left behind, on purpose.

    Intentionally NOT how a paired household should recover a lost device
    -- that's what re-pairing + a normal sync pull already does safely,
    since the server is the durable copy. This exists for standalone
    mobile installs and for the truly-lost-everything disaster case.
    """
    if not force:
        existing = await _existing_counts(db, principal)
        if any(existing.values()):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                detail=RestoreConflict(**existing).model_dump(),
            )

    raw = await file.read()
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
        bundle = json.loads(archive.read("data.json"))
    except (zipfile.BadZipFile, KeyError) as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Not a valid backup zip (missing data.json)"
        ) from exc

    attachment_files: dict[str, bytes] = {}
    for name in archive.namelist():
        if name.startswith("attachments/") and not name.endswith("/"):
            stem = name.removeprefix("attachments/").rsplit(".", 1)[0]
            attachment_files[stem] = archive.read(name)

    household = principal.household_id
    assets = bundle.get("assets") or []
    records = bundle.get("maintenance_records") or []
    schedules = bundle.get("maintenance_schedules") or []
    fuel_logs = bundle.get("fuel_logs") or []
    trip_logs = bundle.get("trip_logs") or []
    categories = bundle.get("maintenance_categories") or []
    attachments = bundle.get("attachments") or []

    asset_ids = _ids(assets)
    record_ids = _ids(records)
    schedule_ids = _ids(schedules)
    fuel_log_ids = _ids(fuel_logs)
    trip_log_ids = _ids(trip_logs)
    attachment_ids = _ids(attachments)

    def remap(ids: dict[str, uuid.UUID], old: Any) -> uuid.UUID | None:
        # A reference to a row that isn't in this backup (not expected from a
        # self-consistent export, but not assumed) is dropped rather than left
        # pointing at a stale, meaningless id.
        return ids.get(old) if old else None

    # 1. Household settings: units, currency, display defaults. Owner-only, like
    # the settings endpoint itself; known keys only, merged into what's there.
    settings = bundle.get("household_settings")
    if isinstance(settings, dict) and principal.role == HouseholdRole.OWNER:
        known = HouseholdSettingsUpdate.model_validate(
            {
                k: v
                for k, v in settings.items()
                if k in HouseholdSettingsUpdate.model_fields
            }
        ).model_dump(exclude_none=True)
        if known:
            target = (
                await db.execute(select(Household).where(Household.id == household))
            ).scalar_one()
            target.settings = {**target.settings, **known}

    # 2. Files: each file's bytes go to this server's own storage (never trusting the
    # backup's storage_key/backend, which point at wherever it came from). Stored
    # before anything else so each asset can be inserted with its photo already
    # set; the links to records, fill-ups, trips and Libraries follow in step 9,
    # once those rows exist. Nothing restored is updated after its insert, which
    # would stamp it with today's updated_at.
    owners = {
        "asset": asset_ids,
        "asset_document": asset_ids,
        "maintenance_record": record_ids,
        "fuel_log": fuel_log_ids,
        "trip_log": trip_log_ids,
    }
    restored_attachment_count = 0
    skipped_attachment_count = 0
    photos: dict[uuid.UUID, uuid.UUID] = {}
    links: list[tuple[str, uuid.UUID, uuid.UUID]] = []
    for row in attachments:
        entity_type = row.get("entity_type")
        owner = (
            owners[entity_type].get(row.get("entity_id"))
            if entity_type in owners
            else None
        )
        data = attachment_files.get(row["id"])
        if owner is None or data is None:
            # An unknown kind, an owner that isn't in this backup, or a JSON row with
            # no file in the archive (the backup was made without files): counted,
            # never silently dropped.
            skipped_attachment_count += 1
            continue

        new_attachment_id = attachment_ids[row["id"]]
        storage_key = f"{household}/{new_attachment_id}/{row['original_filename']}"
        await storage.put(storage_key, data)
        # A phone backup marks a file kept on that phone only as sync_mode "local";
        # the web's export carries the server's own sync_to_devices. Either way such
        # a file stays off phones after the restore.
        sync_to_devices = row.get("sync_to_devices")
        if sync_to_devices is None:
            sync_to_devices = row.get("sync_mode") != "local"
        db.add(
            Attachment(
                **_columns(
                    Attachment,
                    row,
                    id=new_attachment_id,
                    household_id=household,
                    version=1,
                    size_bytes=len(data),
                    storage_backend=StorageBackendType.LOCAL_DISK
                    if storage.__class__.__name__ == "LocalDiskStorage"
                    else StorageBackendType.S3,
                    storage_key=storage_key,
                    # Recomputed from the actual restored bytes rather than
                    # trusted from the backup -- matches upload_attachment's own
                    # behavior, and catches any transport corruption.
                    sha256=hashlib.sha256(data).hexdigest(),
                    sync_to_devices=bool(sync_to_devices),
                )
            )
        )
        restored_attachment_count += 1
        if entity_type == "asset":
            photos[owner] = new_attachment_id
        else:
            links.append((entity_type, owner, new_attachment_id))
    await db.flush()

    # 3. Assets and their detail tables, each with its photo (stored in step 2).
    for row in assets:
        new_id = asset_ids[row["id"]]
        db.add(
            Asset(
                **_columns(
                    Asset,
                    row,
                    id=new_id,
                    household_id=household,
                    version=1,
                    photo_attachment_id=photos.get(new_id),
                )
            )
        )
        defaults = _service_defaults_from_row(row)
        if defaults:
            db.add(
                ServiceDefaults(**_columns(ServiceDefaults, defaults, asset_id=new_id))
            )
        if row.get("vehicle_details"):
            db.add(
                VehicleDetails(
                    **_columns(VehicleDetails, row["vehicle_details"], asset_id=new_id)
                )
            )
        if row.get("equipment_details"):
            db.add(
                EquipmentDetails(
                    **_columns(
                        EquipmentDetails, row["equipment_details"], asset_id=new_id
                    )
                )
            )
        if row.get("property_details"):
            details = row["property_details"]
            db.add(
                PropertyDetails(
                    **_columns(
                        PropertyDetails,
                        details,
                        asset_id=new_id,
                        parent_asset_id=remap(
                            asset_ids, details.get("parent_asset_id")
                        ),
                    )
                )
            )
        if row.get("valuable_details"):
            details = row["valuable_details"]
            db.add(
                ValuableDetails(
                    **_columns(
                        ValuableDetails,
                        details,
                        asset_id=new_id,
                        linked_property_asset_id=remap(
                            asset_ids, details.get("linked_property_asset_id")
                        ),
                    )
                )
            )
    await db.flush()

    # Where each asset is. Set once every asset exists (a shed can be listed before the
    # house it's at), with a plain UPDATE that keeps the backup's updated_at. A backup
    # from before locations has only a property's parent or a valuable's linked
    # property, which mean the same thing.
    for row in assets:
        old_location = row.get("location_asset_id")
        if "location_asset_id" not in row:
            details = row.get("property_details") or row.get("valuable_details") or {}
            old_location = details.get("parent_asset_id") or details.get("linked_property_asset_id")
        location = remap(asset_ids, old_location)
        if location is not None:
            await db.execute(
                update(Asset)
                .where(Asset.id == asset_ids[row["id"]])
                .values(location_asset_id=location, updated_at=_parse_datetime(row["updated_at"]))
            )

    # 4. Custom service types.
    for row in categories:
        db.add(
            MaintenanceCategory(
                **_columns(
                    MaintenanceCategory,
                    row,
                    id=uuid.uuid4(),
                    household_id=household,
                    version=1,
                )
            )
        )

    # 5. Service records. A record's schedule_id and a reminder's
    # last_completed_record_id point at each other, so records go in first without
    # it and step 7 sets it. service_tags and dismissed_at are phone-only fields
    # with no server column, so _columns never sees them.
    for row in records:
        new_id = record_ids[row["id"]]
        db.add(
            MaintenanceRecord(
                **_columns(
                    MaintenanceRecord,
                    row,
                    id=new_id,
                    household_id=household,
                    version=1,
                    asset_id=asset_ids[row["asset_id"]],
                )
            )
        )
    await db.flush()

    # 6. Reminders.
    for row in schedules:
        db.add(
            MaintenanceSchedule(
                **_columns(
                    MaintenanceSchedule,
                    row,
                    id=schedule_ids[row["id"]],
                    household_id=household,
                    version=1,
                    asset_id=asset_ids[row["asset_id"]],
                    last_completed_record_id=remap(
                        record_ids, row.get("last_completed_record_id")
                    ),
                )
            )
        )
    await db.flush()

    # 7. Each record's reminder, now that reminders exist. A plain UPDATE that sets
    # updated_at back to the backup's value: the ORM's onupdate would otherwise
    # stamp the record with today's date.
    for row in records:
        if row.get("schedule_id"):
            await db.execute(
                update(MaintenanceRecord)
                .where(MaintenanceRecord.id == record_ids[row["id"]])
                .values(
                    schedule_id=remap(schedule_ids, row["schedule_id"]),
                    updated_at=_parse_datetime(row["updated_at"]),
                )
            )

    # 8. Fill-ups and trips.
    for row in fuel_logs:
        db.add(
            FuelLog(
                **_columns(
                    FuelLog,
                    row,
                    id=fuel_log_ids[row["id"]],
                    household_id=household,
                    version=1,
                    asset_id=asset_ids[row["asset_id"]],
                )
            )
        )
    for row in trip_logs:
        db.add(
            TripLog(
                **_columns(
                    TripLog,
                    row,
                    id=trip_log_ids[row["id"]],
                    household_id=household,
                    version=1,
                    asset_id=asset_ids[row["asset_id"]],
                )
            )
        )
    await db.flush()

    # 9. Link each file to its record, fill-up, trip or Library.
    for entity_type, owner, attachment_id in links:
        if entity_type == "asset_document":
            db.add(
                AssetAttachment(
                    id=uuid.uuid4(), asset_id=owner, attachment_id=attachment_id
                )
            )
        elif entity_type == "maintenance_record":
            db.add(
                RecordAttachment(
                    id=uuid.uuid4(), record_id=owner, attachment_id=attachment_id
                )
            )
        elif entity_type == "fuel_log":
            db.add(
                FuelLogAttachment(
                    id=uuid.uuid4(), fuel_log_id=owner, attachment_id=attachment_id
                )
            )
        else:
            db.add(
                TripLogAttachment(
                    id=uuid.uuid4(), trip_log_id=owner, attachment_id=attachment_id
                )
            )

    await db.commit()

    return RestoreSummary(
        assets=len(asset_ids),
        fuel_logs=len(fuel_log_ids),
        maintenance_records=len(record_ids),
        maintenance_schedules=len(schedule_ids),
        trip_logs=len(trip_log_ids),
        maintenance_categories=len(categories),
        attachments=restored_attachment_count,
        skipped_attachments=skipped_attachment_count,
    )
