# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Away-from-home access: where setup stands, and turning it on and off.

Tailscale runs inside the all-in-one image, started by its start-up script
(aio/entrypoint.sh) only while the owner has it on. The server never runs
Tailscale itself; it leaves requests in settings.tailscale_dir:

- ``enabled``: run Tailscale.
- ``join.key``: join the household's tailnet with this one-time key (made
  from the owner's credential, so the server is tagged and never expires).
- ``leave``: disconnect and stop. The server's Tailscale identity is kept,
  so turning it on again returns as the same device and name.

The script writes ``status`` ("joined", or "error: ...") after each join.
"""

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
    # unavailable: this setup has no built-in Tailscale. off: not turned on.
    # starting: on, joining. error: joining failed (see error). connected.
    state: str
    error: str | None
    tailnet_host: str | None
    tailnet: str | None
    credential_set: bool
    tags: str

    @property
    def ready(self) -> bool:
        return self.state == "connected" and self.credential_set and bool(self.tailnet_host)


def folder() -> str | None:
    path = get_settings().tailscale_dir
    return path if path and os.path.isdir(path) else None


def _socket(path: str) -> str:
    return os.path.join(path, "tailscaled.sock")


def _read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def _write_private(path: str, text: str) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)


def request_join(join_key: str) -> None:
    """Turns it on: the start-up script joins with this key within seconds."""
    path = folder()
    if not path:
        raise RuntimeError("no Tailscale folder")
    for name in ("leave", "status"):
        try:
            os.remove(os.path.join(path, name))
        except FileNotFoundError:
            pass
    _write_private(os.path.join(path, "join.key"), join_key)
    _write_private(os.path.join(path, "enabled"), "")
    forget_cached_readiness()


def request_leave() -> None:
    """Turns it off: the start-up script disconnects the server and stops
    Tailscale. The device stays listed, offline, in Tailscale's admin page."""
    path = folder()
    if path and os.path.exists(os.path.join(path, "enabled")):
        _write_private(os.path.join(path, "leave"), "")
    forget_cached_readiness()


async def setup_status(db: AsyncSession) -> SetupStatus:
    env = get_settings()
    row = await get_or_create_instance_settings(db)
    base = {
        "credential_set": bool(row.tailscale_oauth_client_id and row.tailscale_oauth_client_secret),
        "tags": env.tailscale_tags,
    }
    path = folder()
    if not path:
        return SetupStatus(state="unavailable", error=None, tailnet_host=None, tailnet=None, **base)
    on = os.path.exists(os.path.join(path, "enabled")) and not os.path.exists(os.path.join(path, "leave"))
    if not on:
        return SetupStatus(state="off", error=None, tailnet_host=None, tailnet=None, **base)
    joining = os.path.exists(os.path.join(path, "join.key"))
    note = _read(os.path.join(path, "status"))
    node = None
    if os.path.exists(_socket(path)):
        try:
            node = await localapi.status(_socket(path))
        except localapi.LocalApiUnavailable:
            node = None
    if node and node.backend_state == "Running" and not joining:
        return SetupStatus(
            state="connected",
            error=None,
            tailnet_host=node.dns_name.rstrip(".") or None,
            tailnet=node.tailnet or None,
            **base,
        )
    if note.startswith("error:") and not joining:
        return SetupStatus(state="error", error=note[len("error:") :].strip(), tailnet_host=None, tailnet=None, **base)
    return SetupStatus(state="starting", error=None, tailnet_host=None, tailnet=None, **base)


_ready_cache: tuple[float, bool] = (0.0, False)
_READY_TTL_SECONDS = 30


async def is_ready_cached(db: AsyncSession) -> bool:
    """For GET /meta, which anyone can call often: at most one LocalAPI call
    every 30 seconds, and none at all when the feature is off."""
    global _ready_cache
    path = folder()
    if not path or not os.path.exists(os.path.join(path, "enabled")):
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
