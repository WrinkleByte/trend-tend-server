# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Automatic setup for away-from-home access (Vikunja #216).

The owner pastes one short-lived Tailscale API access token. With it the
server does what the manual walkthrough asks the owner to do by hand:

1. makes sure the tailnet policy defines Trend & Tend's tag (``tagOwners``),
   by adding just that entry to the owner's policy, comments and layout kept;
   or, for an account used only for Trend & Tend, replaces the policy with
   one that also limits phones to the server's sync port;
2. creates the OAuth credential the server keeps (scope ``auth_keys``, the
   tag), exactly what the manual steps create.

The access token is used for those two calls and nothing else: it is never
stored or logged, and the owner can revoke it straight after.
"""

import json
from dataclasses import dataclass

import httpx

from app.tailscale.keys import API, _message

ADMIN_OWNERS = ["autogroup:admin"]


class SetupRejected(Exception):
    """Tailscale refused a step; the message says which and why."""


@dataclass
class Credential:
    client_id: str
    client_secret: str


@dataclass
class Result:
    # "unchanged" (the tag was already defined), "added" (the tag was added
    # to the existing policy) or "replaced" (Trend-&-Tend-only policy).
    policy: str
    credential: Credential


# --- The policy file (HuJSON: JSON with comments and trailing commas) -------


def _scan(text: str):
    """Yields (index, kind, value, depth) for everything outside comments:
    kind "str" for a string (value decoded), "punct" for { } [ ] , :, and
    "other" for any other character (numbers, true/false/null). depth is the
    {/[ nesting the token sits at."""
    i, depth, n = 0, 0, len(text)
    while i < n:
        c = text[i]
        if text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j
            continue
        if text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            yield i, "str", json.loads(text[i : j + 1]), depth
            i = j + 1
            continue
        if c in "{[":
            yield i, "punct", c, depth
            depth += 1
        elif c in "}]":
            depth -= 1
            yield i, "punct", c, depth
        elif c in ",:":
            yield i, "punct", c, depth
        elif not c.isspace():
            yield i, "other", c, depth
        i += 1


def to_json(text: str) -> dict:
    """The policy as plain data: comments and trailing commas removed."""
    tokens = list(_scan(text))
    out = []
    for k, (_i, kind, value, _depth) in enumerate(tokens):
        if kind == "punct" and value == ",":
            nxt = tokens[k + 1] if k + 1 < len(tokens) else None
            if nxt is None or (nxt[1] == "punct" and nxt[2] in "}]"):
                continue
        if kind == "str":
            out.append(json.dumps(value))
        elif (
            kind == "other"
            and k > 0
            and tokens[k - 1][1] == "other"
            and tokens[k - 1][0] != _i - 1
        ):
            out.append(" " + value)
        else:
            out.append(value)
    return json.loads("".join(out) or "{}")


def _top_level_key(text: str, name: str) -> int | None:
    """Index just after the "{" opening the value of top-level key `name`."""
    tokens = list(_scan(text))
    for k, (_i, kind, value, depth) in enumerate(tokens):
        if kind == "str" and depth == 1 and value == name and k + 2 < len(tokens):
            colon, opener = tokens[k + 1], tokens[k + 2]
            if colon[2] == ":" and opener[1] == "punct":
                return opener[0] + 1 if opener[2] == "{" else None
    return None


def add_tag_owners(text: str, tags: list[str]) -> str | None:
    """The policy with the missing tags defined in tagOwners, or None when
    they all are already. Only inserts text, so the owner's comments,
    order and formatting stay as they were."""
    policy = to_json(text)
    owners = policy.get("tagOwners") or {}
    missing = [t for t in tags if t not in owners]
    if not missing:
        return None
    entries = "".join(
        f"\n\t\t{json.dumps(t)}: {json.dumps(ADMIN_OWNERS)}," for t in missing
    )
    at = _top_level_key(text, "tagOwners")
    if at is not None:
        return text[:at] + entries + text[at:]
    start = next(
        (
            i
            for i, kind, v, depth in _scan(text)
            if kind == "punct" and v == "{" and depth == 0
        ),
        None,
    )
    if start is None:
        raise SetupRejected(
            "Your Tailscale policy file isn't in a form this setup understands. Use the manual steps instead."
        )
    block = (
        "\n\t// Added by Trend & Tend: lets its server add itself and your phones."
        f'\n\t"tagOwners": {{{entries}\n\t}},'
    )
    return text[: start + 1] + block + text[start + 1 :]


def trend_tend_policy(tags: list[str]) -> str:
    """The whole policy for an account used only for Trend & Tend: the tag,
    and phones may reach the server's sync port and nothing else. Same as
    the manual walkthrough shows (web/src/lib/tailscale.ts)."""
    owners = ",\n".join(
        f"    {json.dumps(t)}: {json.dumps(ADMIN_OWNERS)}" for t in tags
    )
    rule = json.dumps(
        {"action": "accept", "src": tags, "dst": [f"{t}:80" for t in tags]},
        separators=(", ", ": "),
    )
    return (
        "// Set up by Trend & Tend: its server and phones, and nothing else.\n"
        f'{{\n  "tagOwners": {{\n{owners}\n  }},\n  "acls": [\n    {rule}\n  ]\n}}\n'
    )


# --- Tailscale's API --------------------------------------------------------


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=20)


def _rejected(r: httpx.Response, what: str) -> SetupRejected:
    reason = _message(r)
    if r.status_code in (401, 403):
        return SetupRejected(
            f"Tailscale didn't accept that access token ({reason or r.status_code}). "
            "Check that you copied all of it, that it hasn't expired, and that your Tailscale account is an Owner or Admin."
        )
    if r.status_code == 412:
        return SetupRejected(
            "Your Tailscale access policy changed while this ran. Nothing was changed; try again."
        )
    return SetupRejected(f"Tailscale refused to {what}: {reason or r.status_code}.")


# What people paste by mistake: Tailscale's other kinds of key, which look
# alike but can't edit the policy or create credentials.
WRONG_KIND = {
    "tskey-auth-": "That's an auth key, which can only add one device. Under \u201cAPI access tokens\u201d on the Keys page, use Generate access token instead; that token starts with \u201ctskey-api-\u201d.",
    "tskey-client-": "That's a credential's secret, not an access token. Under \u201cAPI access tokens\u201d on the Keys page, use Generate access token; that token starts with \u201ctskey-api-\u201d. Or use the manual steps, which take a credential.",
}


async def run(access_token: str, tags: list[str], only_trend_tend: bool) -> Result:
    token = access_token.strip()
    for prefix, message in WRONG_KIND.items():
        if token.startswith(prefix):
            raise SetupRejected(message)
    auth = {"Authorization": f"Bearer {token}"}
    async with _client() as client:
        r = await client.get(
            f"{API}/tailnet/-/acl",
            headers={
                **auth,
                "Accept": "application/hujson",
                "Content-Type": "application/hujson",
            },
        )
        if r.status_code != 200:
            raise _rejected(r, "read your access policy")
        current, etag = r.text, r.headers.get("ETag") or r.headers.get("Etag") or ""
        if only_trend_tend:
            new, policy = trend_tend_policy(tags), "replaced"
        else:
            added = add_tag_owners(current, tags)
            new, policy = (added, "added") if added is not None else (None, "unchanged")
        if new is not None:
            headers = {**auth, "Content-Type": "application/hujson"}
            if etag:
                headers["If-Match"] = '"' + etag.strip('"') + '"'
            r = await client.post(
                f"{API}/tailnet/-/acl", content=new.encode(), headers=headers
            )
            if r.status_code != 200:
                raise _rejected(r, "update your access policy")
        r = await client.post(
            f"{API}/tailnet/-/keys",
            json={
                "keyType": "client",
                "scopes": ["auth_keys"],
                "tags": tags,
                "description": "Trend and Tend server",
            },
            headers=auth,
        )
        if r.status_code != 200:
            raise _rejected(r, "create the credential")
        data = r.json()
        if not data.get("id") or not data.get("key"):
            raise SetupRejected(
                "Tailscale created the credential but didn't return its ID and secret."
            )
        return Result(
            policy=policy,
            credential=Credential(client_id=data["id"], client_secret=data["key"]),
        )
