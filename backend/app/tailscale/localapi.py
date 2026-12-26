# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""The Tailscale add-on container's LocalAPI, over its unix socket."""

from dataclasses import dataclass

import httpx

# tailscaled only answers LocalAPI requests addressed to this host name.
_BASE = "http://local-tailscaled.sock/localapi/v0"


class LocalApiUnavailable(Exception):
    """The socket is missing or tailscaled isn't answering."""


@dataclass
class NodeStatus:
    # tailscaled's state: NoState, NeedsLogin, NeedsMachineAuth, Starting,
    # Running or Stopped.
    backend_state: str
    # Where the owner signs in, while backend_state is NeedsLogin (may be
    # blank until a login has been started).
    auth_url: str
    # This server's name on the tailnet, e.g. trend-tend.tail1234.ts.net.
    dns_name: str
    tailnet: str


def _client(socket_path: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.AsyncHTTPTransport(uds=socket_path), timeout=10)


async def status(socket_path: str) -> NodeStatus:
    try:
        async with _client(socket_path) as c:
            r = await c.get(f"{_BASE}/status", params={"peers": "false"})
            r.raise_for_status()
            data = r.json()
    except (httpx.HTTPError, OSError, ValueError) as exc:
        raise LocalApiUnavailable(str(exc)) from exc
    me = data.get("Self") or {}
    tailnet = (data.get("CurrentTailnet") or {}).get("Name") or ""
    return NodeStatus(
        backend_state=data.get("BackendState") or "NoState",
        auth_url=data.get("AuthURL") or "",
        dns_name=(me.get("DNSName") or "").rstrip("."),
        tailnet=tailnet,
    )
