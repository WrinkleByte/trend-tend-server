# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Where the away-from-home setup stands, in the terms the web page shows."""

import os
import time
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.instance_settings import get_or_create_instance_settings
from app.tailscale import localapi

# The dynamic capability GET /meta lists once phones can get join keys.
CAPABILITY = "away_from_home_access"


@dataclass
class SetupStatus:
    # off: no add-on container configured. unreachable: configured but not
    # answering. needs_login: the owner hasn't signed in yet. starting.
    # connected: on the tailnet.
    state: str
    auth_url: str | None
    tailnet_host: str | None
    tailnet: str | None
    credential_set: bool
    phone_tag: str

    @property
    def ready(self) -> bool:
        return self.state == "connected" and self.credential_set and bool(self.tailnet_host)


def _state(backend_state: str) -> str:
    if backend_state == "Running":
        return "connected"
    if backend_state in ("NeedsLogin", "NeedsMachineAuth", "NoState", "Stopped"):
        return "needs_login"
    return "starting"


async def setup_status(db: AsyncSession) -> SetupStatus:
    env = get_settings()
    row = await get_or_create_instance_settings(db)
    credential_set = bool(row.tailscale_oauth_client_id and row.tailscale_oauth_client_secret)
    base = {"credential_set": credential_set, "phone_tag": env.tailscale_phone_tag}
    # The compose file always passes the socket path; the add-on being off
    # just means nothing is there.
    if not env.tailscale_socket or not os.path.exists(env.tailscale_socket):
        return SetupStatus(state="off", auth_url=None, tailnet_host=None, tailnet=None, **base)
    try:
        node = await localapi.status(env.tailscale_socket)
    except localapi.LocalApiUnavailable:
        return SetupStatus(state="unreachable", auth_url=None, tailnet_host=None, tailnet=None, **base)
    state = _state(node.backend_state)
    return SetupStatus(
        state=state,
        auth_url=node.auth_url or None if state == "needs_login" else None,
        tailnet_host=node.dns_name.rstrip(".") or None if state == "connected" else None,
        tailnet=node.tailnet or None,
        **base,
    )


_ready_cache: tuple[float, bool] = (0.0, False)
_READY_TTL_SECONDS = 30


async def is_ready_cached(db: AsyncSession) -> bool:
    """For GET /meta, which anyone can call often: at most one LocalAPI call
    every 30 seconds, and none at all when the feature is off."""
    global _ready_cache
    socket_path = get_settings().tailscale_socket
    if not socket_path or not os.path.exists(socket_path):
        return False
    checked_at, ready = _ready_cache
    if time.monotonic() - checked_at < _READY_TTL_SECONDS:
        return ready
    ready = (await setup_status(db)).ready
    _ready_cache = (time.monotonic(), ready)
    return ready


def forget_cached_readiness() -> None:
    global _ready_cache
    _ready_cache = (0.0, False)
