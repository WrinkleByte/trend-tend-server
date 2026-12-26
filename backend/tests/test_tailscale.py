"""Away-from-home access through Tailscale (Vikunja #216): the setup endpoints,
join keys for phones, and the capability GET /meta lists once it's ready. The
add-on's LocalAPI and Tailscale's API are faked."""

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
def node(monkeypatch, tmp_path):
    """A fake add-on: set .state to change what tailscaled reports."""

    class Node:
        state = "NeedsLogin"
        auth_url = "https://login.tailscale.com/a/abc123"

    n = Node()

    async def fake_status(path):
        return localapi.NodeStatus(
            backend_state=n.state,
            auth_url=n.auth_url,
            dns_name="trend-tend.tail1234.ts.net." if n.state == "Running" else "",
            tailnet="household.example",
        )

    sock = tmp_path / "tailscaled.sock"
    sock.write_text("")
    monkeypatch.setattr(get_settings(), "tailscale_socket", str(sock))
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
            raise keys.CredentialRejected("requested tags [tag:trend-tend-phone] are invalid or not permitted")

    async def fake_mint(cid, secret, tag, description="Trend and Tend phone"):
        calls["mint"].append((cid, tag))
        return keys.JoinKey(key=f"tskey-auth-{len(calls['mint'])}", key_id="k1", expires="2026-12-26T18:00:00Z")

    monkeypatch.setattr(keys, "check", fake_check)
    monkeypatch.setattr(keys, "mint", fake_mint)
    return calls


async def test_status_says_off_when_the_add_on_isnt_configured(client):
    admin = await _register(client, "admin@example.com", "Home")
    r = await client.get("/api/v1/tailscale/status", headers=admin)
    assert r.status_code == 200
    assert r.json()["state"] == "off" and r.json()["ready"] is False


async def test_setup_is_for_the_instance_admin_only(client, node):
    await _register(client, "admin@example.com", "Home")
    other = await _register(client, "bob@example.com", "Other")
    assert (await client.get("/api/v1/tailscale/status", headers=other)).status_code == 403
    r = await client.put("/api/v1/tailscale/credential", headers=other, json={"client_id": "a", "client_secret": "b"})
    assert r.status_code == 403


async def test_the_admin_signs_in_saves_a_credential_and_phones_get_keys(client, node, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")

    r = await client.get("/api/v1/tailscale/status", headers=admin)
    assert r.json()["state"] == "needs_login"
    assert r.json()["auth_url"] == "https://login.tailscale.com/a/abc123"

    node.state = "Running"
    r = await client.get("/api/v1/tailscale/status", headers=admin)
    body = r.json()
    assert body["state"] == "connected"
    assert body["tailnet_host"] == "trend-tend.tail1234.ts.net"
    assert body["credential_set"] is False and body["ready"] is False

    # Not ready yet: no credential.
    assert (await client.post("/api/v1/tailscale/join-key", headers=admin)).status_code == 409

    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    assert r.status_code == 200 and r.json()["ready"] is True
    assert tailscale_api["check"] == [("cid", "tag:trend-tend-phone")]
    assert "good-secret" not in r.text

    r = await client.post("/api/v1/tailscale/join-key", headers=admin)
    assert r.status_code == 200
    assert r.json() == {
        "auth_key": "tskey-auth-1",
        "tailnet_host": "trend-tend.tail1234.ts.net",
        "port": 80,
        "expires": "2026-12-26T18:00:00Z",
    }

    meta = (await client.get("/api/v1/meta")).json()
    assert service.CAPABILITY in meta["capabilities"]


async def test_a_paired_phone_gets_a_key_with_its_api_key(client, node, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    node.state = "Running"
    await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    created = await client.post("/api/v1/api-tokens", headers=admin, json={"name": "Phone"})
    assert created.status_code in (200, 201), created.text
    token = created.json().get("token") or created.json().get("raw_token")
    r = await client.post("/api/v1/tailscale/join-key", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200 and r.json()["auth_key"].startswith("tskey-auth-")


async def test_a_rejected_credential_is_not_saved_and_says_why(client, node, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    r = await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "wrong"})
    assert r.status_code == 400
    assert "invalid or not permitted" in r.json()["detail"]
    assert (await client.get("/api/v1/tailscale/status", headers=admin)).json()["credential_set"] is False


async def test_removing_the_credential_stops_keys_and_the_capability(client, node, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    node.state = "Running"
    await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    r = await client.delete("/api/v1/tailscale/credential", headers=admin)
    assert r.json()["credential_set"] is False
    assert (await client.post("/api/v1/tailscale/join-key", headers=admin)).status_code == 409
    assert service.CAPABILITY not in (await client.get("/api/v1/meta")).json()["capabilities"]


async def test_no_socket_means_off(client, monkeypatch):
    admin = await _register(client, "admin@example.com", "Home")
    monkeypatch.setattr(get_settings(), "tailscale_socket", "/nonexistent/tailscaled.sock")
    service.forget_cached_readiness()
    assert (await client.get("/api/v1/tailscale/status", headers=admin)).json()["state"] == "off"


async def test_an_unreachable_add_on_is_reported_not_crashed(client, monkeypatch, tmp_path):
    admin = await _register(client, "admin@example.com", "Home")
    dead = tmp_path / "tailscaled.sock"
    dead.write_text("not a socket")
    monkeypatch.setattr(get_settings(), "tailscale_socket", str(dead))
    service.forget_cached_readiness()
    r = await client.get("/api/v1/tailscale/status", headers=admin)
    assert r.json()["state"] == "unreachable"
    assert (await client.get("/api/v1/meta")).status_code == 200
    service.forget_cached_readiness()


async def test_join_keys_are_rate_limited(client, node, tailscale_api):
    admin = await _register(client, "admin@example.com", "Home")
    node.state = "Running"
    await client.put("/api/v1/tailscale/credential", headers=admin, json={"client_id": "cid", "client_secret": "good-secret"})
    codes = [(await client.post("/api/v1/tailscale/join-key", headers=admin)).status_code for _ in range(11)]
    assert codes[:10] == [200] * 10 and codes[10] == 429


def test_several_tags_can_be_given_with_commas():
    assert keys._tags("tag:trend-tend-phone") == ["tag:trend-tend-phone"]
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
