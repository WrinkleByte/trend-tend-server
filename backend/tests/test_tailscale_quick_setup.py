# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Automatic away-from-home setup (Vikunja #216): one access token defines the
tag in the household's Tailscale policy and creates the server's credential.
Tailscale's API is faked; the policy file handling is tested on real shapes."""

import json

import httpx
import pytest

from app.config import get_settings
from app.tailscale import keys, localapi, quick_setup, service

DEFAULT_POLICY = """// Example/default ACLs for unrestricted connections.
{
	// Declare static groups of users. Use autogroups for all users or users with a specific role.
	// "groups": {
	//   "group:example": ["alice@example.com", "bob@example.com"],
	// },

	// Define the tags which can be applied to devices and by which users.
	// "tagOwners": {
	//   "tag:example": ["autogroup:admin"],
	// },

	"grants": [
		// Allow all connections.
		{"src": ["*"], "dst": ["*"], "ip": ["*"]},
	],
	"ssh": [
		{
			"action": "check",
			"src":    ["autogroup:member"],
			"dst":    ["autogroup:self"],
			"users":  ["autogroup:nonroot", "root"],
		},
	],
}
"""


# --- The policy file -------------------------------------------------------


def test_adds_the_tag_to_tailscales_default_policy_keeping_its_comments():
    new = quick_setup.add_tag_owners(DEFAULT_POLICY, ["tag:trend-tend"])
    data = quick_setup.to_json(new)
    assert data["tagOwners"] == {"tag:trend-tend": ["autogroup:admin"]}
    assert data["grants"] == quick_setup.to_json(DEFAULT_POLICY)["grants"]
    assert data["ssh"] == quick_setup.to_json(DEFAULT_POLICY)["ssh"]
    # Only inserted: every original line is still there, comments included.
    assert all(line in new for line in DEFAULT_POLICY.splitlines())


def test_adds_to_an_existing_tagowners_and_keeps_its_tags():
    policy = '{\n  "tagOwners": {"tag:nas": ["me@example.com"],},\n  /* mine */ "acls": [],\n}'
    data = quick_setup.to_json(quick_setup.add_tag_owners(policy, ["tag:trend-tend"]))
    assert data["tagOwners"] == {"tag:trend-tend": ["autogroup:admin"], "tag:nas": ["me@example.com"]}
    assert data["acls"] == []


def test_a_policy_that_already_has_the_tag_is_left_alone():
    policy = '{"tagOwners": {"tag:trend-tend": ["autogroup:admin"]}}'
    assert quick_setup.add_tag_owners(policy, ["tag:trend-tend"]) is None


def test_strings_that_look_like_comments_or_braces_are_not_parsed_as_such():
    policy = '{"x": "a // b { c", "y": [1, 2.5, true, false, null]}'
    data = quick_setup.to_json(quick_setup.add_tag_owners(policy, ["tag:trend-tend"]))
    assert data["x"] == "a // b { c" and data["y"] == [1, 2.5, True, False, None]


def test_an_empty_policy_gets_the_tag():
    data = quick_setup.to_json(quick_setup.add_tag_owners("{}", ["tag:trend-tend"]))
    assert data == {"tagOwners": {"tag:trend-tend": ["autogroup:admin"]}}


def test_the_trend_tend_only_policy_limits_phones_to_the_sync_port():
    data = quick_setup.to_json(quick_setup.trend_tend_policy(["tag:trend-tend"]))
    assert data == {
        "tagOwners": {"tag:trend-tend": ["autogroup:admin"]},
        "acls": [{"action": "accept", "src": ["tag:trend-tend"], "dst": ["tag:trend-tend:80"]}],
    }


# --- The endpoint ----------------------------------------------------------


@pytest.fixture
def ts_dir(monkeypatch, tmp_path):
    folder = tmp_path / "tailscale"
    folder.mkdir()

    async def fake_status(path):
        return localapi.NodeStatus(backend_state="NeedsLogin", auth_url="", dns_name="", tailnet="")

    monkeypatch.setattr(get_settings(), "tailscale_dir", str(folder))
    monkeypatch.setattr(localapi, "status", fake_status)
    service.forget_cached_readiness()
    yield folder
    service.forget_cached_readiness()


@pytest.fixture
def tailscale(monkeypatch):
    """A fake Tailscale API. .policy is the tailnet's policy file; .calls
    records every request; set .token to change the token it accepts."""

    class Api:
        token = "tskey-api-good"
        policy = DEFAULT_POLICY
        etag = "e1"
        fail_policy_write = None

    api = Api()
    api.calls = []  # every request, in order

    def handler(request: httpx.Request) -> httpx.Response:
        api.calls.append((request.method, request.url.path, dict(request.headers), request.content))
        if request.headers.get("authorization") != f"Bearer {api.token}":
            return httpx.Response(401, json={"message": "API token invalid"})
        if request.url.path == "/api/v2/tailnet/-/acl" and request.method == "GET":
            return httpx.Response(200, text=api.policy, headers={"ETag": f'"{api.etag}"'})
        if request.url.path == "/api/v2/tailnet/-/acl" and request.method == "POST":
            if request.headers.get("if-match") != f'"{api.etag}"':
                return httpx.Response(412, json={"message": "precondition failed"})
            if api.fail_policy_write:
                return httpx.Response(400, json={"message": api.fail_policy_write})
            api.policy = request.content.decode()
            api.etag = "e2"
            return httpx.Response(200, text=api.policy)
        if request.url.path == "/api/v2/tailnet/-/keys" and request.method == "POST":
            body = json.loads(request.content)
            assert body["keyType"] == "client" and body["scopes"] == ["auth_keys"]
            if "tagOwners" not in api.policy or not all(t in quick_setup.to_json(api.policy).get("tagOwners", {}) for t in body["tags"]):
                return httpx.Response(400, json={"message": f"requested tags {body['tags']} are invalid or not permitted"})
            return httpx.Response(200, json={"id": "kClient123CNTRL", "key": "tskey-client-kClient123CNTRL-secret"})
        return httpx.Response(404, json={"message": "not found"})

    monkeypatch.setattr(quick_setup, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    minted = []

    async def fake_mint(cid, secret, tag, description="Trend and Tend phone"):
        minted.append((cid, secret, tag, description))
        return keys.JoinKey(key="tskey-auth-server", key_id="k1", expires="soon")

    monkeypatch.setattr(keys, "mint", fake_mint)
    api.minted = minted
    return api


async def _admin(client):
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": "admin@example.com", "password": "correct horse battery staple", "display_name": "A", "household_name": "Home"},
    )
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_one_token_sets_everything_up(client, ts_dir, tailscale):
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["policy_change"] == "added" and body["credential_set"] is True and body["state"] == "starting"
    # The policy now defines the tag and still has everything it had.
    assert quick_setup.to_json(tailscale.policy)["tagOwners"] == {"tag:trend-tend": ["autogroup:admin"]}
    assert "Allow all connections." in tailscale.policy
    # The server joins with a key from the new credential, kept for later.
    assert tailscale.minted == [("kClient123CNTRL", "tskey-client-kClient123CNTRL-secret", "tag:trend-tend", "Trend and Tend server")]
    assert (ts_dir / "join.key").read_text() == "tskey-auth-server"
    assert (ts_dir / "enabled").exists()
    # The access token went to Tailscale only, and isn't in the response.
    assert "tskey-api-good" not in r.text and "secret" not in r.text


async def test_the_access_token_is_never_stored(client, ts_dir, tailscale, db_session):
    from sqlalchemy import text

    admin = await _admin(client)
    await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good"})
    row = (await db_session.execute(text("select * from instance_settings"))).mappings().one()
    assert all("tskey-api-good" not in str(v) for v in row.values())
    assert all("tskey-api-good" not in p.read_text() for p in ts_dir.iterdir() if p.is_file())


async def test_an_account_just_for_trend_tend_gets_the_limiting_policy(client, ts_dir, tailscale):
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good", "only_trend_tend": True})
    assert r.json()["policy_change"] == "replaced"
    assert quick_setup.to_json(tailscale.policy)["acls"][0]["dst"] == ["tag:trend-tend:80"]


async def test_a_policy_that_already_has_the_tag_is_not_written(client, ts_dir, tailscale):
    tailscale.policy = '{"tagOwners": {"tag:trend-tend": ["autogroup:admin"]}}'
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good"})
    assert r.json()["policy_change"] == "unchanged"
    assert [c[0] + " " + c[1] for c in tailscale.calls] == ["GET /api/v2/tailnet/-/acl", "POST /api/v2/tailnet/-/keys"]


async def test_the_policy_write_is_conditional_on_what_was_read(client, ts_dir, tailscale):
    admin = await _admin(client)
    await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good"})
    write = next(c for c in tailscale.calls if c[0] == "POST" and c[1].endswith("/acl"))
    assert write[2]["if-match"] == '"e1"' and write[2]["content-type"] == "application/hujson"


async def test_a_wrong_token_changes_nothing_and_says_why(client, ts_dir, tailscale):
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-wrong"})
    assert r.status_code == 400 and "didn't accept that access token" in r.json()["detail"]
    assert tailscale.policy == DEFAULT_POLICY and not (ts_dir / "enabled").exists()
    assert (await client.get("/api/v1/tailscale/status", headers=admin)).json()["credential_set"] is False


async def test_tailscale_refusing_the_policy_is_reported(client, ts_dir, tailscale):
    tailscale.fail_policy_write = 'line 3: unknown field "x"'
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good"})
    assert r.status_code == 400 and 'unknown field "x"' in r.json()["detail"]
    assert not (ts_dir / "enabled").exists()


async def test_quick_setup_is_for_the_instance_admin_only(client, ts_dir, tailscale):
    await _admin(client)
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": "bob@example.com", "password": "correct horse battery staple", "display_name": "B", "household_name": "Other"},
    )
    other = {"Authorization": f"Bearer {r.json()['access_token']}"}
    r = await client.post("/api/v1/tailscale/quick-setup", headers=other, json={"access_token": "tskey-api-good"})
    assert r.status_code == 403 and tailscale.calls == []


async def test_unavailable_without_the_built_in_tailscale(client, tailscale):
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": "tskey-api-good"})
    assert r.status_code == 409 and tailscale.calls == []


@pytest.mark.parametrize("pasted", ["tskey-auth-kABC123CNTRL-xyz", "tskey-client-kABC123CNTRL-xyz"])
async def test_a_pasted_auth_key_or_client_secret_is_recognised(client, ts_dir, tailscale, pasted):
    admin = await _admin(client)
    r = await client.post("/api/v1/tailscale/quick-setup", headers=admin, json={"access_token": pasted})
    assert r.status_code == 400 and "Generate access token" in r.json()["detail"]
    assert tailscale.calls == []
