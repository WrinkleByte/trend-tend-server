# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.models.household import HouseholdRole, InviteStatus


class HouseholdResponse(BaseModel):
    id: uuid.UUID
    name: str
    owner_user_id: uuid.UUID
    settings: dict
    created_at: datetime
    # The caller's own role in this household — lets clients conditionally
    # show owner-only actions (invite/revoke/remove-member) without a
    # separate "who am I" lookup.
    my_role: HouseholdRole
    # The caller's own user id, for the same reason. The mobile apps
    # authenticate with an API key and genuinely cannot otherwise know which
    # user they are, which makes an "only show my stuff" filter (keyed on
    # asset.owner_user_id) impossible to evaluate client-side. The web app
    # doesn't need it — its filtering happens server-side in list_assets.
    my_user_id: uuid.UUID

    model_config = {"from_attributes": True}


class HouseholdCreate(BaseModel):
    name: str


class HouseholdSettingsUpdate(BaseModel):
    """Household-owner-settable defaults for the mobile apps' device-global
    cosmetic/unit settings (see tendfida-mobile's AppSettings.swift /
    AndroidAppSettings.kt) -- an individual device can still locally
    override any of these. Values mirror the same CarDisplayTheme raw
    cases / UnitFormatter.unitSystem(key) "imperial"/"metric" keys used by
    the per-vehicle override fields on VehicleDetailsIn. Merged into (not
    replacing) Household.settings on update, so that JSONB column stays
    forward-compatible with unrelated future keys this schema doesn't know
    about yet."""

    car_display_theme: str | None = None
    stylized_plate_enabled: bool | None = None
    unit_system: str | None = None
    # The household's currency for showing money (capability "household_currency",
    # Vikunja #203): an ISO 4217 code, stored upper-case. "" clears it, so each phone
    # falls back to its own region's currency. Display only: amounts are never
    # converted, and records keep their own currency field.
    currency: str | None = None

    @field_validator("currency")
    @classmethod
    def _iso_4217(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        code = value.strip().upper()
        if len(code) != 3 or not code.isascii() or not code.isalpha():
            raise ValueError(
                "currency must be a three-letter ISO 4217 code, like USD or EUR"
            )
        return code


class MembershipResponse(BaseModel):
    id: uuid.UUID
    household_id: uuid.UUID
    user_id: uuid.UUID
    role: HouseholdRole
    joined_at: datetime

    model_config = {"from_attributes": True}


class HouseholdMemberResponse(BaseModel):
    user_id: uuid.UUID
    # "" for an app-only member added without an address (see
    # app/core/api_token_issuing.py's public_email); a plain str, not
    # EmailStr, for that reason. Clients must not treat it as required.
    email: str
    display_name: str
    role: HouseholdRole
    joined_at: datetime
    # False for an app-only member: no password, so no web sign-in. Their
    # devices are paired with a key the owner creates for them.
    has_login: bool = True


class AppOnlyMemberCreate(BaseModel):
    """An owner adding a family member who won't have a web account of their
    own. Email is optional: given, it's a real address they can later use
    with "Forgot password" to get a web login; omitted, they're app-only."""

    display_name: str = Field(min_length=1, max_length=200)
    email: EmailStr | None = None
    role: HouseholdRole = HouseholdRole.MEMBER


class InviteCreate(BaseModel):
    invited_email: EmailStr
    role: HouseholdRole = HouseholdRole.MEMBER


class InviteResponse(BaseModel):
    id: uuid.UUID
    invited_email: str
    role: HouseholdRole
    status: InviteStatus
    token: str
    created_at: datetime
    expires_at: datetime

    model_config = {"from_attributes": True}


class InviteCreateResponse(InviteResponse):
    """Everything InviteResponse carries, plus whether the invite email
    actually went out — so the UI can say "emailed to X" instead of implying
    a delivery that never happened when SMTP is off or the relay refused.

    A separate schema rather than a nullable field on InviteResponse: the
    listing endpoint returns invites created long ago, for which "was an
    email sent" is not something we store and would always have to be null.
    """

    email_sent: bool


class InvitePreviewResponse(BaseModel):
    """What an unauthenticated visitor sees at a `/join?token=...` link
    before deciding to register or accept — deliberately excludes the
    household's id/owner/settings, which the invite token doesn't need to
    reveal."""

    household_name: str
    invited_email: str
    role: HouseholdRole
    status: InviteStatus
    expires_at: datetime


class AcceptInviteRequest(BaseModel):
    token: str
