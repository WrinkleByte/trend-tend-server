# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""A whole household survives backup and restore: every row, every column, every file.

The test fills one household with every kind of data the server keeps, every column set
to a value that isn't its default (so a dropped column can't hide behind one). It exports
it the way the web app does, restores the zip into a second, empty household, and then
compares the two table by table:

- every row comes back, and nothing extra;
- every column matches, except those NOT_RESTORED (import_restore.py) names, with why;
- every reference (asset, record, reminder, file) points at the restored copy of
  what it pointed at before;
- every file's bytes are identical (and its SHA-256 matches).

Two guards keep it honest as the schema grows: every table is either backed up or
listed in NOT_BACKED_UP with a reason, and the seed must give every compared column a
non-default value. So a column or table added later fails here until export and
restore carry it, or it's named as deliberately left out.
"""

import hashlib
import io
import json
import os
import uuid
import zipfile
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Integer,
    Numeric,
    String,
    Text,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB

import app.models  # noqa: F401  (registers every table)
from app.api.v1.import_restore import NOT_RESTORED
from app.db.base import Base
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
from app.models.household import Household
from app.models.maintenance_category import MaintenanceCategory
from app.models.maintenance_record import MaintenanceRecord, RecordAttachment
from app.models.maintenance_schedule import MaintenanceSchedule
from app.models.trip_log import TripLog, TripLogAttachment
from app.schemas.household import HouseholdSettingsUpdate
from app.storage.factory import get_storage_backend

# Everything a household backup carries, in the order references can be resolved.
BACKED_UP = [
    Attachment,
    Asset,
    VehicleDetails,
    ServiceDefaults,
    EquipmentDetails,
    PropertyDetails,
    ValuableDetails,
    MaintenanceCategory,
    MaintenanceRecord,
    MaintenanceSchedule,
    FuelLog,
    TripLog,
    AssetAttachment,
    RecordAttachment,
    FuelLogAttachment,
    TripLogAttachment,
]

# Tables a household backup deliberately leaves out, and why.
NOT_BACKED_UP = {
    "users": "accounts belong to the server, not to a household's data",
    "households": "the restore goes into an existing household; its settings are compared separately",
    "household_memberships": "who belongs to the household being restored into is that household's business",
    "household_invites": "pending invitations, not data",
    "api_tokens": "credentials are never part of a backup",
    "refresh_tokens": "credentials are never part of a backup",
    "password_reset_tokens": "credentials are never part of a backup",
    "sync_devices": "a phone pairs with the restored household afresh",
    "instance_settings": "server-wide settings, not a household's",
}

# Columns the restore leaves behind on purpose. sha256 and size_bytes are recomputed
# from the restored bytes, so they must still match and are compared like any other.
EXCLUDED = set(NOT_RESTORED) - {"sha256", "size_bytes"}

# Values the API checks or the apps understand, where a generated string wouldn't do.
# Each differs from the column's default, so a restore that drops it fails.
MEANINGFUL = {
    ("assets", "status"): "archived",
    ("vehicle_details", "mileage_unit"): "km",
    ("vehicle_details", "unit_system_override"): "metric",
    ("vehicle_details", "fuel_type"): "diesel",
    ("equipment_details", "unit_system_override"): "imperial",
    ("equipment_details", "fuel_reading_unit"): "odometer",
    ("maintenance_records", "currency"): "EUR",
    ("fuel_logs", "currency"): "EUR",
    ("maintenance_schedules", "interval_type"): "usage",
    ("maintenance_schedules", "usage_field"): "odometer",
    ("trip_logs", "purpose"): "business",
}

# Not seeded: the household and its row ids come from the code, references are set
# explicitly, and a deleted row would (rightly) not be exported.
NOT_SEEDED = {"id", "household_id", "deleted_at"}


def _sample(column, n: int):
    """A distinctive, valid value for a column: different per row (n) and never the
    column's default."""
    key = (column.table.name, column.name)
    if key in MEANINGFUL:
        return MEANINGFUL[key]
    kind = column.type
    default = (
        column.default.arg
        if column.default is not None and column.default.is_scalar
        else None
    )
    if isinstance(kind, Boolean):
        return not default if default is not None else bool(n % 2)
    if isinstance(kind, DateTime):
        return datetime(2025, 3, 1, 8, 0, tzinfo=UTC) + timedelta(
            hours=n * 7 + len(column.name)
        )
    if isinstance(kind, Date):
        return date(2025, 1, 1) + timedelta(days=n * 3 + len(column.name))
    if isinstance(kind, Numeric):
        scale = kind.scale or 0
        return (Decimal(10 + n) + Decimal(len(column.name)) / 100).quantize(
            Decimal(1).scaleb(-scale)
        )
    if isinstance(kind, Integer):
        return 1000 + n * 17 + len(column.name)
    if isinstance(kind, JSONB):
        return {"seeded": n}
    if isinstance(kind, (String, Text)):
        length = getattr(kind, "length", None) or 200
        return f"{column.name}-{n}"[-length:]
    raise AssertionError(
        f"no sample value for {key} ({kind}); add one to _sample or MEANINGFUL"
    )


def _seed(model, n: int, **fixed):
    """A row with every column set: references from `fixed`, the rest from _sample."""
    values = {}
    for column in model.__table__.columns:
        if column.name in fixed or column.name in NOT_SEEDED or column.foreign_keys:
            continue
        values[column.name] = _sample(column, n)
    values.update(fixed)
    return model(**values)


async def _seed_household(db, household_id: uuid.UUID) -> None:
    storage = get_storage_backend()
    n = iter(range(1, 1000))

    async def file(name: str, content_type: str, size: int, **extra) -> Attachment:
        data = hashlib.sha256(name.encode()).digest() * (size // 32 + 1)
        data = data[:size]
        att_id = uuid.uuid4()
        key = f"{household_id}/{att_id}/{name}"
        await storage.put(key, data)
        row = _seed(
            Attachment,
            next(n),
            id=att_id,
            household_id=household_id,
            original_filename=name,
            content_type=content_type,
            size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            storage_backend=StorageBackendType.LOCAL_DISK,
            storage_key=key,
            **extra,
        )
        db.add(row)
        return row

    photo = await file("golf.jpg", "image/jpeg", 70_000)
    manual = await file(
        "owners-manual.pdf", "application/pdf", 250_000, sync_to_devices=False
    )
    warranty = await file("warranty.pdf", "application/pdf", 9_000)
    invoice = await file("oil-change.pdf", "application/pdf", 12_000)
    receipt = await file("pump.jpg", "image/jpeg", 40_000)
    odometer = await file("odometer.jpg", "image/jpeg", 30_000)
    await db.flush()

    def asset(asset_type: str, **fixed) -> Asset:
        row = _seed(
            Asset,
            next(n),
            id=uuid.uuid4(),
            household_id=household_id,
            asset_type=asset_type,
            **fixed,
        )
        db.add(row)
        return row

    house = asset("property")
    await db.flush()
    # Locations: the car is at the house, the furnace is a property inside it, and the
    # ring lives there (the last two also carry the older fields that mean the same).
    vehicle = asset("vehicle", photo_attachment_id=photo.id, location_asset_id=house.id)
    equipment = asset("equipment")
    furnace = asset("property", location_asset_id=house.id)
    ring = asset("valuable", location_asset_id=house.id)
    await db.flush()

    db.add(_seed(VehicleDetails, next(n), asset_id=vehicle.id))
    db.add(_seed(ServiceDefaults, next(n), asset_id=vehicle.id))
    db.add(_seed(ServiceDefaults, next(n), asset_id=equipment.id))
    db.add(_seed(EquipmentDetails, next(n), asset_id=equipment.id))
    db.add(_seed(PropertyDetails, next(n), asset_id=house.id))
    db.add(
        _seed(PropertyDetails, next(n), asset_id=furnace.id, parent_asset_id=house.id)
    )
    db.add(
        _seed(
            ValuableDetails,
            next(n),
            asset_id=ring.id,
            linked_property_asset_id=house.id,
        )
    )
    for _ in range(2):
        db.add(
            _seed(
                MaintenanceCategory, next(n), id=uuid.uuid4(), household_id=household_id
            )
        )

    oil = _seed(
        MaintenanceRecord,
        next(n),
        id=uuid.uuid4(),
        household_id=household_id,
        asset_id=vehicle.id,
    )
    filters = _seed(
        MaintenanceRecord,
        next(n),
        id=uuid.uuid4(),
        household_id=household_id,
        asset_id=equipment.id,
    )
    db.add_all([oil, filters])
    await db.flush()
    schedule = _seed(
        MaintenanceSchedule,
        next(n),
        id=uuid.uuid4(),
        household_id=household_id,
        asset_id=vehicle.id,
        last_completed_record_id=oil.id,
    )
    db.add(schedule)
    await db.flush()
    # The record points back at its reminder: set without touching updated_at.
    await db.execute(
        update(MaintenanceRecord)
        .where(MaintenanceRecord.id == oil.id)
        .values(schedule_id=schedule.id, updated_at=oil.updated_at)
    )

    fill_up = _seed(
        FuelLog,
        next(n),
        id=uuid.uuid4(),
        household_id=household_id,
        asset_id=vehicle.id,
    )
    trip = _seed(
        TripLog,
        next(n),
        id=uuid.uuid4(),
        household_id=household_id,
        asset_id=vehicle.id,
    )
    db.add_all([fill_up, trip])
    await db.flush()

    db.add_all(
        [
            AssetAttachment(
                id=uuid.uuid4(), asset_id=vehicle.id, attachment_id=manual.id
            ),
            AssetAttachment(
                id=uuid.uuid4(), asset_id=ring.id, attachment_id=warranty.id
            ),
            RecordAttachment(
                id=uuid.uuid4(), record_id=oil.id, attachment_id=invoice.id
            ),
            FuelLogAttachment(
                id=uuid.uuid4(), fuel_log_id=fill_up.id, attachment_id=receipt.id
            ),
            TripLogAttachment(
                id=uuid.uuid4(), trip_log_id=trip.id, attachment_id=odometer.id
            ),
        ]
    )

    household = (
        await db.execute(select(Household).where(Household.id == household_id))
    ).scalar_one()
    household.settings = {
        **household.settings,
        "unit_system": "metric",
        "currency": "EUR",
        "car_display_theme": "sport",
        "stylized_plate_enabled": True,
    }
    await db.commit()


async def _web_export(client, headers) -> bytes:
    """The backup zip the web app's Export page makes, built the same way: the same API
    calls as web/src/api/export.ts, files named <id><extension> as in ExportPage.tsx."""

    async def get(path: str):
        response = await client.get(f"/api/v1{path}", headers=headers)
        assert response.status_code == 200, (path, response.text)
        return response.json()

    assets = await get("/assets")
    fuel_logs = await get("/fuel-logs")
    records = await get("/maintenance-records")
    trip_logs = await get("/trip-logs")
    groups = []
    for asset in assets:
        if asset["photo_attachment_id"]:
            groups.append(
                (
                    "asset",
                    asset["id"],
                    [await get(f"/attachments/{asset['photo_attachment_id']}")],
                )
            )
    for asset in assets:
        groups.append(
            (
                "asset_document",
                asset["id"],
                await get(f"/attachments?linked_asset_id={asset['id']}"),
            )
        )
    for record in records:
        groups.append(
            (
                "maintenance_record",
                record["id"],
                await get(f"/attachments?record_id={record['id']}"),
            )
        )
    for log in fuel_logs:
        groups.append(
            ("fuel_log", log["id"], await get(f"/attachments?fuel_log_id={log['id']}"))
        )
    for trip in trip_logs:
        groups.append(
            (
                "trip_log",
                trip["id"],
                await get(f"/attachments?trip_log_id={trip['id']}"),
            )
        )
    seen, entries = set(), []
    for entity_type, entity_id, attachments in groups:
        for attachment in attachments:
            if attachment["id"] not in seen:
                seen.add(attachment["id"])
                entries.append(
                    {**attachment, "entity_type": entity_type, "entity_id": entity_id}
                )

    bundle = {
        "exported_at": datetime.now(UTC).isoformat(),
        "assets": assets,
        "fuel_logs": fuel_logs,
        "maintenance_records": records,
        "maintenance_schedules": await get("/maintenance-schedules"),
        "trip_logs": trip_logs,
        "maintenance_categories": await get("/maintenance-categories"),
        "household_settings": (await get("/households/me"))["settings"],
        "attachments": entries,
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("data.json", json.dumps(bundle))
        for entry in entries:
            blob = await client.get(
                f"/api/v1/attachments/{entry['id']}/blob", headers=headers
            )
            assert blob.status_code == 200
            name = entry["original_filename"]
            extension = name[name.rindex(".") :] if "." in name else ""
            archive.writestr(f"attachments/{entry['id']}{extension}", blob.content)
    return buffer.getvalue()


async def _rows(db, model, household_id, ids: dict[str, set]) -> list[dict]:
    """A household's rows of one table, as {column: value}. Tables without a
    household_id are reached through what they belong to."""
    table = model.__table__
    query = select(table)
    if "household_id" in table.c:
        query = query.where(table.c.household_id == household_id)
    elif "asset_id" in table.c:
        query = query.where(table.c.asset_id.in_(ids["assets"]))
    elif "record_id" in table.c:
        query = query.where(table.c.record_id.in_(ids["maintenance_records"]))
    elif "fuel_log_id" in table.c:
        query = query.where(table.c.fuel_log_id.in_(ids["fuel_logs"]))
    elif "trip_log_id" in table.c:
        query = query.where(table.c.trip_log_id.in_(ids["trip_logs"]))
    else:
        raise AssertionError(
            f"don't know how to find {table.name}'s rows for a household"
        )
    rows = [dict(row._mapping) for row in (await db.execute(query)).all()]
    if "id" in table.c:
        ids[table.name] = {row["id"] for row in rows}
    return rows


def _compared(model) -> list[str]:
    return [
        c.name
        for c in model.__table__.columns
        if c.name not in EXCLUDED and not c.foreign_keys
    ]


def _references(model) -> list[str]:
    return [
        c.name
        for c in model.__table__.columns
        if c.foreign_keys and c.name not in EXCLUDED
    ]


def test_every_table_is_backed_up_or_named_as_left_out():
    tables = set(Base.metadata.tables)
    backed_up = {model.__tablename__ for model in BACKED_UP}
    unaccounted = tables - backed_up - set(NOT_BACKED_UP)
    assert not unaccounted, (
        f"new tables neither backed up nor in NOT_BACKED_UP: {sorted(unaccounted)}"
    )
    assert not backed_up & set(NOT_BACKED_UP)


async def test_household_survives_web_export_and_restore(client, db_session):
    async def register(email: str) -> dict:
        response = await client.post(
            "/api/v1/auth/register",
            json={
                "email": email,
                "password": "correct horse battery staple",
                "display_name": email,
                "household_name": email,
            },
        )
        assert response.status_code == 201
        token = response.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        me = (await client.get("/api/v1/households/me", headers=headers)).json()
        return {"headers": headers, "household": uuid.UUID(me["id"])}

    original = await register("original@example.com")
    restored = await register("restored@example.com")
    await _seed_household(db_session, original["household"])

    backup = await _web_export(client, original["headers"])
    if os.environ.get("WB_SAVE_WEB_BACKUP"):
        # For the phones' test: a real web-format backup to restore there too.
        Path(os.environ["WB_SAVE_WEB_BACKUP"]).write_bytes(backup)
    response = await client.post(
        "/api/v1/import/restore",
        headers=restored["headers"],
        files={"file": ("backup.zip", backup, "application/zip")},
    )
    assert response.status_code == 201, response.text
    assert response.json()["skipped_attachments"] == 0

    db_session.expire_all()
    before_ids: dict[str, set] = {}
    after_ids: dict[str, set] = {}
    id_map: dict[uuid.UUID, uuid.UUID] = {}
    problems: list[str] = []
    pairs: list[tuple[str, list[str], dict, dict]] = []

    for model in BACKED_UP:
        name = model.__tablename__
        before = await _rows(db_session, model, original["household"], before_ids)
        after = await _rows(db_session, model, restored["household"], after_ids)
        assert before, f"the seed left {name} empty, so it proves nothing"
        compared = _compared(model)
        references = _references(model)
        primary = [c.name for c in model.__table__.primary_key]

        # The seed must give every compared column a value that isn't its default,
        # or a restore that drops the column would still look right.
        for column_name in compared:
            if column_name in NOT_SEEDED:
                continue
            column = model.__table__.c[column_name]
            default = (
                column.default.arg
                if column.default is not None and column.default.is_scalar
                else None
            )
            assert any(
                row[column_name] is not None and row[column_name] != default
                for row in before
            ), f"{name}.{column_name} is never seeded with a non-default value"

        if len(after) != len(before):
            problems.append(
                f"{name}: {len(before)} rows backed up, {len(after)} restored"
            )
            continue

        # Detail tables are keyed by their asset; join tables are nothing but
        # references; everything else is matched on its own content.
        by_content = primary == ["id"] and bool(compared)
        key_columns = (
            compared if by_content else (primary if primary != ["id"] else references)
        )

        def key(row, mapped: bool, by_content=by_content, key_columns=key_columns):
            if by_content:
                return tuple(row[c] for c in key_columns)
            return tuple(
                id_map.get(row[c], row[c]) if mapped else row[c] for c in key_columns
            )

        unmatched = {key(row, mapped=False): row for row in after}
        for row in before:
            twin = unmatched.pop(key(row, mapped=True), None)
            if twin is None:
                closest = max(
                    after, key=lambda other: sum(other[c] == row[c] for c in compared)
                )
                diffs = [
                    f"{c}: {row[c]!r} -> {closest[c]!r}"
                    for c in compared
                    if row[c] != closest[c]
                ]
                problems.append(
                    f"{name}: a row didn't come back intact ({'; '.join(diffs) or 'references'})"
                )
                continue
            if "id" in row:
                id_map[row["id"]] = twin["id"]
            pairs.append((name, references, row, twin))

    # References last: a record and its reminder point at each other, so both
    # tables have to be matched up before either can be checked.
    for name, references, row, twin in pairs:
        for column_name in references:
            old, new = row[column_name], twin[column_name]
            if (old is None) != (new is None) or (
                old is not None and id_map.get(old) != new
            ):
                problems.append(
                    f"{name}.{column_name} doesn't point at the restored copy of what it pointed at"
                )

    assert not problems, "\n".join(problems)

    # Every file, byte for byte.
    storage = get_storage_backend()
    files = (await db_session.execute(select(Attachment))).scalars().all()
    by_id = {f.id: f for f in files}
    for old_id in before_ids["attachments"]:
        old, new = by_id[old_id], by_id[id_map[old_id]]
        assert await storage.get(new.storage_key) == await storage.get(
            old.storage_key
        ), old.original_filename
        assert new.sha256 == old.sha256

    # The household's own settings: units, currency and display defaults.
    households = {
        h.id: h.settings
        for h in (await db_session.execute(select(Household))).scalars().all()
    }
    for setting in HouseholdSettingsUpdate.model_fields:
        if setting in households[original["household"]]:
            assert (
                households[restored["household"]].get(setting)
                == households[original["household"]][setting]
            ), setting
