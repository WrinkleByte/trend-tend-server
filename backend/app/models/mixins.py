# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

import uuid
from datetime import UTC, datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, declared_attr, mapped_column

from app.models.edit_stamp import EDIT_STAMP_MAX_LENGTH, new_server_stamp


def utcnow() -> datetime:
    return datetime.now(UTC)


class SyncedEntityMixin:
    """Sync envelope shared by every entity that syncs to mobile/web clients.

    `version` drives optimistic-concurrency conflict *detection* (the client's
    base_version vs. this row's current version); `edit_stamp` drives the
    last-write-wins *resolution* policy, with `updated_at` as the fallback for
    rows stamped before edit stamps existed. `updated_at` stays what pull
    cursors page on. See docs/architecture.md Section 3 and edit_stamp.py.
    Applied to Asset, MaintenanceRecord, MaintenanceSchedule, Attachment —
    entities that flow through the generic sync protocol. Household/User/
    memberships/invites/tokens are managed via dedicated endpoints instead.
    """

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)

    @declared_attr
    def household_id(cls) -> Mapped[uuid.UUID]:
        return mapped_column(UUID(as_uuid=True), ForeignKey("households.id"), nullable=False, index=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    @declared_attr
    def updated_by_device_id(cls):
        return mapped_column(UUID(as_uuid=True), ForeignKey("sync_devices.id"), nullable=True)

    @declared_attr
    def updated_by_user_id(cls):
        """Which household member last changed this row, as opposed to
        updated_by_device_id's *which device*. One person with a phone and a
        laptop is two devices, and a paired API key is a third — none of which
        answer "who did this" on a shared household's history.

        Always server-set from Principal.user_id, never from a client payload:
        the *SyncData schemas are full-row-replace on push, so a trusted-input
        version of this field would let any client attribute its own edits to
        another member. See sync.py's _apply_change, which excludes it from
        base_data for exactly that reason.

        Nullable, and stays nullable: rows created before this column existed
        have no answer, imported rows deliberately have none (import_restore),
        and deleting a user nulls it rather than cascading away their history.
        """
        return mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)

    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    # When and where this row was really edited (edit_stamp.py). Sync push stores the
    # stamp the device sent; every other write -- the web app, an older phone, an
    # import -- gets one from the server's clock here, because onupdate only fires
    # when the UPDATE doesn't set the column itself. Nullable: rows from before the
    # column existed have no answer, and clients fall back to updated_at for them.
    edit_stamp: Mapped[str | None] = mapped_column(
        String(EDIT_STAMP_MAX_LENGTH), default=new_server_stamp, onupdate=new_server_stamp, nullable=True
    )
