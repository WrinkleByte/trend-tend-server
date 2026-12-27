# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.capabilities import API_VERSION, CAPABILITIES
from app.core.version import APP_VERSION
from app.db.session import get_db
from app.tailscale import service as tailscale_service

router = APIRouter(tags=["meta"])


class MetaResponse(BaseModel):
    server_version: str
    api_version: int
    capabilities: list[str]
    # Optional web app pages this server's operator turned on (WEB_LOCATIONS ->
    # "locations"). Unlike capabilities, these say what the web app shows, not
    # what the API supports.
    web_features: list[str] = []


@router.get("/meta", response_model=MetaResponse)
async def meta(db: AsyncSession = Depends(get_db)) -> MetaResponse:
    """What this server is and what it supports. No sign-in needed: it's the
    first thing a client asks, and it reveals nothing beyond the version that
    /health already shows. See app/core/capabilities.py for the rules."""
    web_features = ["locations"] if get_settings().web_locations else []
    capabilities = list(CAPABILITIES)
    # Not a fixed capability: listed only while phones can actually get join
    # keys (Vikunja #216), so an app offers "Sync away from home" exactly then.
    if await tailscale_service.is_ready_cached(db):
        capabilities.append(tailscale_service.CAPABILITY)
    return MetaResponse(
        server_version=APP_VERSION,
        api_version=API_VERSION,
        capabilities=capabilities,
        web_features=web_features,
    )
