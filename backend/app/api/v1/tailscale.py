# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Away-from-home access (Vikunja #216). The instance admin connects this
server to their own Tailscale network and saves a credential that can make
one-time join keys; any paired phone can then ask for a key and reach this
server from anywhere through the Tailscale code built into the app."""

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_current_principal, require_instance_admin
from app.config import get_settings
from app.core.instance_settings import get_or_create_instance_settings
from app.core.rate_limit import RateLimiter
from app.db.session import get_db
from app.tailscale import keys, service

router = APIRouter(prefix="/tailscale", tags=["tailscale"])

# The port the add-on forwards to this server (see docker-compose.prod.yml's
# tailscale-serve.json).
TAILNET_PORT = 80

_join_key_limiter = RateLimiter(times=10, seconds=3600)


class SetupStatusResponse(BaseModel):
    state: str
    auth_url: str | None
    tailnet_host: str | None
    tailnet: str | None
    credential_set: bool
    phone_tag: str
    ready: bool


class CredentialUpdate(BaseModel):
    client_id: str = Field(min_length=1, max_length=255)
    client_secret: str = Field(min_length=1, max_length=255)


class JoinKeyResponse(BaseModel):
    auth_key: str
    tailnet_host: str
    port: int
    expires: str


def _response(s: service.SetupStatus) -> SetupStatusResponse:
    return SetupStatusResponse(
        state=s.state,
        auth_url=s.auth_url,
        tailnet_host=s.tailnet_host,
        tailnet=s.tailnet,
        credential_set=s.credential_set,
        phone_tag=s.phone_tag,
        ready=s.ready,
    )


@router.get("/status", response_model=SetupStatusResponse)
async def get_status(
    principal: Principal = Depends(require_instance_admin),
    db: AsyncSession = Depends(get_db),
) -> SetupStatusResponse:
    """Where setup stands. While the server isn't signed in, auth_url is the
    link Tailscale offers for the owner to sign in with. The server itself
    can only read the add-on's state: signing in and out happen on
    Tailscale's side (its sign-in page, and removing the device in its admin
    page), since tailscaled allows those only to root."""
    return _response(await service.setup_status(db))


@router.put("/credential", response_model=SetupStatusResponse)
async def save_credential(
    payload: CredentialUpdate,
    principal: Principal = Depends(require_instance_admin),
    db: AsyncSession = Depends(get_db),
) -> SetupStatusResponse:
    """Checks the credential by making (and deleting) a phone key, then saves it."""
    client_id, client_secret = payload.client_id.strip(), payload.client_secret.strip()
    try:
        await keys.check(client_id, client_secret, get_settings().tailscale_phone_tag)
    except keys.CredentialRejected as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Tailscale said: {exc}") from exc
    row = await get_or_create_instance_settings(db)
    row.tailscale_oauth_client_id = client_id
    row.tailscale_oauth_client_secret = client_secret
    await db.commit()
    service.forget_cached_readiness()
    return _response(await service.setup_status(db))


@router.delete("/credential", response_model=SetupStatusResponse)
async def remove_credential(
    principal: Principal = Depends(require_instance_admin),
    db: AsyncSession = Depends(get_db),
) -> SetupStatusResponse:
    row = await get_or_create_instance_settings(db)
    row.tailscale_oauth_client_id = None
    row.tailscale_oauth_client_secret = None
    await db.commit()
    service.forget_cached_readiness()
    return _response(await service.setup_status(db))


@router.post("/join-key", response_model=JoinKeyResponse, dependencies=[Depends(_join_key_limiter)])
async def create_join_key(
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> JoinKeyResponse:
    """A one-time key for the calling phone to join the household's tailnet,
    and the name to reach this server by once it has."""
    current = await service.setup_status(db)
    if not current.ready:
        raise HTTPException(status.HTTP_409_CONFLICT, "Away-from-home access isn't set up on this server.")
    row = await get_or_create_instance_settings(db)
    try:
        key = await keys.mint(
            row.tailscale_oauth_client_id or "",
            row.tailscale_oauth_client_secret or "",
            current.phone_tag,
        )
    except keys.CredentialRejected as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Tailscale refused a key: {exc}") from exc
    return JoinKeyResponse(auth_key=key.key, tailnet_host=current.tailnet_host or "", port=TAILNET_PORT, expires=key.expires)
