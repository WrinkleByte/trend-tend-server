# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""One-time join keys from Tailscale's API, made with the owner's OAuth
credential (https://tailscale.com/kb/1215/oauth-clients)."""

import re
from dataclasses import dataclass

import httpx

API = "https://api.tailscale.com/api/v2"
# A phone has an hour to use its key; it's single-use either way.
KEY_LIFETIME_SECONDS = 3600


class CredentialRejected(Exception):
    """Tailscale refused the credential or the key request. The message is
    Tailscale's own, which names the problem (wrong secret, missing tag)."""


@dataclass
class JoinKey:
    key: str
    key_id: str
    expires: str


def _tags(tag: str) -> list[str]:
    """One tag, or several separated by commas: Tailscale refuses a key that
    asks for fewer tags than the OAuth credential holds."""
    return [t.strip() for t in tag.split(",") if t.strip()]


async def _token(client: httpx.AsyncClient, client_id: str, client_secret: str) -> str:
    r = await client.post(f"{API}/oauth/token", data={"client_id": client_id, "client_secret": client_secret})
    if r.status_code != 200:
        raise CredentialRejected(_message(r) or "Tailscale didn't accept this client ID and secret.")
    token = r.json().get("access_token")
    if not token:
        raise CredentialRejected("Tailscale returned no access token.")
    return token


def _message(r: httpx.Response) -> str:
    try:
        return str(r.json().get("message") or r.json().get("error_description") or "")
    except ValueError:
        return ""


async def mint(client_id: str, client_secret: str, tag: str, description: str = "Trend and Tend phone") -> JoinKey:
    """Creates a single-use, pre-approved, tagged key that expires in an hour."""
    async with httpx.AsyncClient(timeout=15) as client:
        token = await _token(client, client_id, client_secret)
        body = {
            "capabilities": {
                "devices": {
                    "create": {"reusable": False, "ephemeral": False, "preauthorized": True, "tags": _tags(tag)}
                }
            },
            "expirySeconds": KEY_LIFETIME_SECONDS,
            # Tailscale allows only letters, digits, spaces and a few
            # punctuation marks here ("&" is refused).
            "description": re.sub(r"[^A-Za-z0-9 ._-]", "", description)[:50],
        }
        r = await client.post(f"{API}/tailnet/-/keys", json=body, headers={"Authorization": f"Bearer {token}"})
        if r.status_code != 200:
            raise CredentialRejected(_message(r) or f"Tailscale refused the key request ({r.status_code}).")
        data = r.json()
        return JoinKey(key=data["key"], key_id=data.get("id", ""), expires=data.get("expires", ""))


async def revoke(client_id: str, client_secret: str, key_id: str) -> None:
    async with httpx.AsyncClient(timeout=15) as client:
        token = await _token(client, client_id, client_secret)
        await client.delete(f"{API}/tailnet/-/keys/{key_id}", headers={"Authorization": f"Bearer {token}"})


async def check(client_id: str, client_secret: str, tag: str) -> None:
    """Proves the credential can make phone keys: makes one and deletes it
    straight away. Raises CredentialRejected with Tailscale's reason."""
    key = await mint(client_id, client_secret, tag, description="Trend and Tend setup check")
    if key.key_id:
        await revoke(client_id, client_secret, key.key_id)
