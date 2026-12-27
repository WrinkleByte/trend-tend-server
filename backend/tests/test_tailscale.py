# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Away-from-home access through Tailscale (Vikunja #216): the setup endpoints,
join keys for phones, and the capability GET /meta lists once it's ready. The
image's Tailscale folder, its LocalAPI and Tailscale's API are faked."""

import pytest

from app.config import get_settings
from app.tailscale import keys, localapi, service


async def _register(client, email, household):
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "correct horse battery staple", "display_name": email, "household_name": household},
    )
    assert r.status_code == 201
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def ts_dir(monkeypatch, tmp_path):
    """The all-in-one image's Tailscale folder, with a fake tailscaled: set
    .state to change what it reports, and call .joined() to play the image's
    start-up script finishing a join."""

    folder = tmp_path / "tailscale"
    folder.mkdir()

    class Node:
        state = "NeedsLogin"
        path = folder

        def joined(self, state="Running"):
            (folder / "join.key").unlink(missing_ok=True)
            (folder / "tailscaled.sock").write_text("")
            (folder / "status").write_text("joined\n")
            self.state = state
            service.forget_cached_readiness()

    n = Node()

    async def fake_status(path):
        return localapi.NodeStatus(
            backend_state=n.state,
            auth_url="",
            dns_name="trend-tend.tail1234.ts.net." if n.state == "Running" else "",
            tailnet="household.example",
        )

    monkeypatch.setattr(get_settings(), "tailscale_dir", str(folder))
    monkeypatch.setattr(localapi, "status", fake_status)
    service.forget_cached_readiness()
    yield n
    service.forget_cached_readiness()


@pytest.fixture
def tailscale_api(monkeypatch):
    calls = {"check": [], "mint": []}

    async def fake_check(cid, secret, tag):
        calls["check"].append((cid, tag))
        if secret != "good-secret":
            raise keys.CredentialRejected("requested tags [tag:trend-tend] are invalid or not permitted")

    async def fake_mint(cid, secret, tag, description="Trend and Tend phone"):
        if secret != "good-secret":
            raise keys.CredentialRejected("requested tags [tag:trend-tend] are invalid or not permitted")
        calls["mint"].append((cid, tag, description))
        return keys.JoinKey(key=f"tskey-auth-{len(calls['mint'])}", key_id="k1", expires="2026-12-26T18:00:00Z")

    monkeypatch.setattr(keys, "check", fake_check)
    monkeypatch.setattr(keys, "mint", fake_mint)
    return calls


async def _turn_on(client, admin, ts_dir):
    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    assert r.status_code == 200, r.text
    ts_dir.joined()
    return r


async def test_unavailable_without_the_built_in_tailscale(client, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    r = await client.get("/api/v1/tailscale/status", headers=admin)
    assert r.status_code == 200
    assert r.json()["state"] == "unavailable" and r.json()["ready"] is False
    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    assert r.status_code == 409 and "server image" in r.json()["detail"]
    assert tailscale_api["mint"] == []


async def test_setup_is_for_the_instance_admin_only(client, ts_dir):
    await _register(client, "admin@example.com", "Home")
    other = await _register(client, "bob@example.com", "Other")
    assert (await client.get("/api/v1/tailscale/status", headers=other)).status_code == 403
    r = await client.put("/api/v1/tailscale/credential", headers=other, json={"client_id": "a", "client_secret": "b"})
    assert r.status_code == 403
    assert (await client.delete("/api/v1/tailscale/credential", headers=other)).status_code == 403


async def test_off_until_turned_on_and_no_tailscale_traffic(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    r = await client.get("/api/v1/tailscale/status", headers=admin)
    assert r.json()["state"] == "off"
    assert service.CAPABILITY not in (await client.get("/api/v1/meta")).json()["capabilities"]
    assert not (ts_dir.path / "enabled").exists()
    assert tailscale_api["mint"] == []


async def test_saving_the_credential_joins_the_server_and_phones_get_keys(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    assert r.status_code == 200
    assert r.json()["state"] == "starting" and r.json()["ready"] is False
    assert "good-secret" not in r.text
    # The server's own key, tagged, handed to the start-up script privately.
    assert tailscale_api["mint"] == [("cid", "tag:trend-tend", "Trend and Tend server")]
    key_file = ts_dir.path / "join.key"
    assert key_file.read_text() == "tskey-auth-1"
    assert key_file.stat().st_mode & 0o777 == 0o600
    assert (ts_dir.path / "enabled").exists()

    ts_dir.joined()
    body = (await client.get("/api/v1/tailscale/status", headers=admin)).json()
    assert body["state"] == "connected" and body["ready"] is True
    assert body["tailnet_host"] == "trend-tend.tail1234.ts.net"

    r = await client.post("/api/v1/tailscale/join-key", headers=admin)
    assert r.status_code == 200
    assert r.json() == {
        "auth_key": "tskey-auth-2",
        "tailnet_host": "trend-tend.tail1234.ts.net",
        "port": 80,
        "expires": "2026-12-26T18:00:00Z",
    }
    assert service.CAPABILITY in (await client.get("/api/v1/meta")).json()["capabilities"]


async def test_a_new_credential_while_connected_is_only_checked(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    await _turn_on(client, admin, ts_dir)
    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid2", "client_secret": "good-secret"})
    assert r.status_code == 200 and r.json()["state"] == "connected"
    assert tailscale_api["check"] == [("cid2", "tag:trend-tend")]
    assert len(tailscale_api["mint"]) == 1
    assert not (ts_dir.path / "join.key").exists()


async def test_a_paired_phone_gets_a_key_with_its_api_key(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    await _turn_on(client, admin, ts_dir)
    created = await client.post("/api/v1/api-tokens", headers=admin, json={"name": "Phone"})
    assert created.status_code in (200, 201), created.text
    token = created.json().get("token") or created.json().get("raw_token")
    r = await client.post("/api/v1/tailscale/join-key", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200 and r.json()["auth_key"].startswith("tskey-auth-")


async def test_a_rejected_credential_is_not_saved_and_says_why(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "wrong"})
    assert r.status_code == 400
    assert "invalid or not permitted" in r.json()["detail"]
    body = (await client.get("/api/v1/tailscale/status", headers=admin)).json()
    assert body["credential_set"] is False and body["state"] == "off"
    assert not (ts_dir.path / "enabled").exists()


async def test_a_failed_join_is_reported(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    (ts_dir.path / "join.key").unlink()
    (ts_dir.path / "status").write_text("error: backend error: invalid key: unable to validate API key\n")
    body = (await client.get("/api/v1/tailscale/status", headers=admin)).json()
    assert body["state"] == "error"
    assert body["error"] == "backend error: invalid key: unable to validate API key"
    # Saving the credential again starts a fresh join.
    await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    assert (ts_dir.path / "join.key").exists() and not (ts_dir.path / "status").exists()


async def test_turning_off_signs_out_and_stops_keys(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    await _turn_on(client, admin, ts_dir)
    r = await client.delete("/api/v1/tailscale/credential", headers=admin)
    assert r.json()["credential_set"] is False and r.json()["state"] == "off"
    assert (ts_dir.path / "leave").exists()
    assert (await client.post("/api/v1/tailscale/join-key", headers=admin)).status_code == 409
    assert service.CAPABILITY not in (await client.get("/api/v1/meta")).json()["capabilities"]


async def test_an_unanswering_tailscale_reads_as_starting(client, ts_dir, tailscale_api, monkeypatch):
    admin = await _register(client, "admin@example.com", "Home")
    await _turn_on(client, admin, ts_dir)

    async def dead(path):
        raise localapi.LocalApiUnavailable("no answer")

    monkeypatch.setattr(localapi, "status", dead)
    service.forget_cached_readiness()
    assert (await client.get("/api/v1/tailscale/status", headers=admin)).json()["state"] == "starting"
    assert (await client.get("/api/v1/meta")).status_code == 200


async def test_join_keys_are_rate_limited(client, ts_dir, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    await _turn_on(client, admin, ts_dir)
    codes = [(await client.post("/api/v1/tailscale/join-key", headers=admin)).status_code for _ in range(11)]
    assert codes[:10] == [200] * 10 and codes[10] == 429


def test_several_tags_can_be_given_with_commas():
    assert keys._tags("tag:trend-tend") == ["tag:trend-tend"]
    assert keys._tags("tag:a, tag:b,") == ["tag:a", "tag:b"]


async def test_key_requests_send_tailscale_a_description_it_accepts(monkeypatch):
    sent = {}

    class FakeResponse:
        def __init__(self, status_code, payload):
            self.status_code, self._payload = status_code, payload

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, data=None, json=None, headers=None):
            if url.endswith("/oauth/token"):
                return FakeResponse(200, {"access_token": "t"})
            sent.update(json)
            return FakeResponse(200, {"key": "tskey-auth-x", "id": "k1", "expires": "soon"})

    monkeypatch.setattr(keys.httpx, "AsyncClient", FakeClient)
    key = await keys.mint("cid", "secret", "tag:a,tag:b", description="Trend & Tend phone")
    assert key.key == "tskey-auth-x"
    assert sent["description"] == "Trend  Tend phone"
    assert sent["capabilities"]["devices"]["create"]["tags"] == ["tag:a", "tag:b"]
    assert sent["capabilities"]["devices"]["create"]["reusable"] is False
