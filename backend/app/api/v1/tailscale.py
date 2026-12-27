# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Away-from-home access (Vikunja #216). The instance admin saves a Tailscale
credential that can make one-time join keys; the server joins the
household's own Tailscale network with one, and any paired phone can then ask
for a key and reach this server from anywhere through the Tailscale code
built into the app."""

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

# The port the start-up script forwards to this server on the tailnet.
TAILNET_PORT = 80

_join_key_limiter = RateLimiter(times=10, seconds=3600)

UNAVAILABLE = (
    "Away-from-home access needs the Trend & Tend server image, which has Tailscale built in; "
    "this setup doesn't have it."
)


class SetupStatusResponse(BaseModel):
    state: str
    error: str | None
    tailnet_host: str | None
    tailnet: str | None
    credential_set: bool
    tags: str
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
        error=s.error,
        tailnet_host=s.tailnet_host,
        tailnet=s.tailnet,
        credential_set=s.credential_set,
        tags=s.tags,
        ready=s.ready,
    )


@router.get("/status", response_model=SetupStatusResponse)
async def get_status(
    principal: Principal = Depends(require_instance_admin),
    db: AsyncSession = Depends(get_db),
) -> SetupStatusResponse:
    """Where setup stands, for the web page's walkthrough."""
    return _response(await service.setup_status(db))


@router.put("/credential", response_model=SetupStatusResponse)
async def save_credential(
    payload: CredentialUpdate,
    principal: Principal = Depends(require_instance_admin),
    db: AsyncSession = Depends(get_db),
) -> SetupStatusResponse:
    """Saves the owner's credential and turns away-from-home access on: the
    credential makes this server's own key (proving it works), and the
    server joins the household's tailnet with it within seconds. Already
    connected, a new credential is just checked and saved."""
    if not service.folder():
        raise HTTPException(status.HTTP_409_CONFLICT, UNAVAILABLE)
    client_id, client_secret = payload.client_id.strip(), payload.client_secret.strip()
    tags = get_settings().tailscale_tags
    current = await service.setup_status(db)
    try:
        if current.state == "connected":
            await keys.check(client_id, client_secret, tags)
            server_key = None
        else:
            server_key = await keys.mint(client_id, client_secret, tags, description="Trend and Tend server")
    except keys.CredentialRejected as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Tailscale said: {exc}") from exc
    row = await get_or_create_instance_settings(db)
    row.tailscale_oauth_client_id = client_id
    row.tailscale_oauth_client_secret = client_secret
    await db.commit()
    if server_key:
        service.request_join(server_key.key)
    service.forget_cached_readiness()
    return _response(await service.setup_status(db))


@router.delete("/credential", response_model=SetupStatusResponse)
async def turn_off(
    principal: Principal = Depends(require_instance_admin),
    db: AsyncSession = Depends(get_db),
) -> SetupStatusResponse:
    """Turns away-from-home access off: forgets the credential, and the
    server disconnects from the household's tailnet and stops contacting
    Tailscale. Phones already set up stop syncing away from home until it's
    turned on again, which brings the server back under the same name."""
    row = await get_or_create_instance_settings(db)
    row.tailscale_oauth_client_id = None
    row.tailscale_oauth_client_secret = None
    await db.commit()
    service.request_leave()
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
            current.tags,
        )
    except keys.CredentialRejected as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Tailscale refused a key: {exc}") from exc
    return JoinKeyResponse(auth_key=key.key, tailnet_host=current.tailnet_host or "", port=TAILNET_PORT, expires=key.expires)
