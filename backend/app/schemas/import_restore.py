# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

from pydantic import BaseModel


class RestoreSummary(BaseModel):
    """What actually landed in the household after a restore -- returned so
    the caller can show the user something more useful than a bare 200."""

    assets: int
    fuel_logs: int
    maintenance_records: int
    maintenance_schedules: int
    # Defaults keep this additive for older web apps that read only the fields above.
    trip_logs: int = 0
    maintenance_categories: int = 0
    attachments: int
    # Files that couldn't be restored: a row with no file in the archive (the
    # backup was made without files), an owner that isn't in the backup, or a
    # kind this server doesn't know -- counted rather than silently dropped, so
    # such a backup doesn't look like it fully restored.
    skipped_attachments: int


class RestoreConflict(BaseModel):
    """409 body when the household already has data and the caller didn't
    pass force=true -- tells them exactly what's blocking it rather than a
    bare "Conflict"."""

    existing_assets: int
    existing_fuel_logs: int
    existing_maintenance_records: int
    existing_maintenance_schedules: int
