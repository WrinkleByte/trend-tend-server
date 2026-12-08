# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Edit stamps (Vikunja #198): when and where a row was really edited, carried as sent."""

import uuid
from datetime import UTC, datetime, timedelta

from app.models.edit_stamp import (
    SERVER_STAMP_DEVICE,
    accept_client_stamp,
    format_stamp,
    is_valid_stamp,
)

DEVICE = "3f2c9a1e-0000-4000-8000-000000000001"


def _day(day: int) -> str:
    return format_stamp(int(datetime(2026, 11, day, 9, tzinfo=UTC).timestamp() * 1000), 0, DEVICE)


MONDAY, TUESDAY, WEDNESDAY = _day(23), _day(24), _day(25)


async def _register_device(client, auth_headers, name="Stamp Device") -> str:
    response = await client.post(
        "/api/v1/sync/devices",
        headers=auth_headers,
        json={"platform": "android", "device_name": name},
    )
    assert response.status_code == 201
    return response.json()["id"]


async def _push(client, auth_headers, device_id, asset_id, base_version, *, stamp=None, deleted=False, name="Mower"):
    change = {
        "entity_type": "asset",
        "id": asset_id,
        "base_version": base_version,
        "client_updated_at": "2026-11-23T09:00:00Z",
        "data": {"asset_type": "equipment", "name": name},
        "deleted": deleted,
    }
    if stamp is not None:
        change["edit_stamp"] = stamp
    response = await client.post(
        "/api/v1/sync/push", headers=auth_headers, json={"device_id": device_id, "changes": [change]}
    )
    assert response.status_code == 200
    return response.json()["results"][0]


async def _pulled(client, auth_headers, device_id, asset_id) -> dict:
    pull = await client.post("/api/v1/sync/pull", headers=auth_headers, json={"cursor": None, "device_id": device_id})
    assert pull.status_code == 200
    return next(c for c in pull.json()["changes"] if c["id"] == asset_id)


async def test_a_pushed_stamp_comes_back_unchanged_to_other_devices(client, auth_headers):
    phone = await _register_device(client, auth_headers, "Phone")
    other = await _register_device(client, auth_headers, "Other")
    asset_id = str(uuid.uuid4())

    assert (await _push(client, auth_headers, phone, asset_id, 0, stamp=MONDAY))["status"] == "accepted"

    # Pushed on a later day than it was made; the stamp still says Monday.
    assert (await _pulled(client, auth_headers, other, asset_id))["data"]["edit_stamp"] == MONDAY


async def test_an_update_and_a_delete_keep_the_stamp_they_were_sent_with(client, auth_headers):
    phone = await _register_device(client, auth_headers, "Phone")
    other = await _register_device(client, auth_headers, "Other")
    asset_id = str(uuid.uuid4())

    await _push(client, auth_headers, phone, asset_id, 0, stamp=MONDAY)
    await _push(client, auth_headers, phone, asset_id, 1, stamp=TUESDAY, name="Mower 2")
    assert (await _pulled(client, auth_headers, other, asset_id))["data"]["edit_stamp"] == TUESDAY

    await _push(client, auth_headers, phone, asset_id, 2, stamp=WEDNESDAY, deleted=True)
    pulled = await _pulled(client, auth_headers, other, asset_id)
    assert pulled["deleted"] is True
    assert pulled["data"]["edit_stamp"] == WEDNESDAY


async def test_re_sending_the_same_stamp_keeps_it(client, auth_headers):
    """An unchanged column is left out of the UPDATE, and the server would then stamp the
    row itself. A row passed on unchanged must keep the stamp it already has."""
    phone = await _register_device(client, auth_headers, "Phone")
    other = await _register_device(client, auth_headers, "Other")
    asset_id = str(uuid.uuid4())

    await _push(client, auth_headers, phone, asset_id, 0, stamp=MONDAY)
    await _push(client, auth_headers, phone, asset_id, 1, stamp=MONDAY)

    assert (await _pulled(client, auth_headers, other, asset_id))["data"]["edit_stamp"] == MONDAY


async def test_an_older_app_gets_a_server_stamp_as_before(client, auth_headers):
    phone = await _register_device(client, auth_headers, "Old phone")
    other = await _register_device(client, auth_headers, "Other")
    asset_id = str(uuid.uuid4())

    await _push(client, auth_headers, phone, asset_id, 0)
    first = (await _pulled(client, auth_headers, other, asset_id))["data"]["edit_stamp"]
    await _push(client, auth_headers, phone, asset_id, 1, name="Renamed")
    second = (await _pulled(client, auth_headers, other, asset_id))["data"]["edit_stamp"]

    assert first.endswith("." + SERVER_STAMP_DEVICE)
    assert second.endswith("." + SERVER_STAMP_DEVICE)
    assert second >= first


async def test_a_web_edit_is_stamped_too(client, auth_headers):
    """Writes outside sync push (the web app's REST calls) must also move the stamp, or a
    phone comparing stamps would see the web's edit as older than it is."""
    phone = await _register_device(client, auth_headers, "Phone")
    asset_id = str(uuid.uuid4())
    await _push(client, auth_headers, phone, asset_id, 0, stamp=MONDAY)

    response = await client.patch(f"/api/v1/assets/{asset_id}", headers=auth_headers, json={"name": "Web rename"})
    assert response.status_code == 200, response.text

    stamp = (await _pulled(client, auth_headers, await _register_device(client, auth_headers), asset_id))["data"][
        "edit_stamp"
    ]
    assert stamp.endswith("." + SERVER_STAMP_DEVICE)
    assert stamp > MONDAY


async def test_a_conflict_answer_carries_the_servers_stamp(client, auth_headers):
    phone = await _register_device(client, auth_headers, "Phone")
    asset_id = str(uuid.uuid4())
    await _push(client, auth_headers, phone, asset_id, 0, stamp=MONDAY)
    await _push(client, auth_headers, phone, asset_id, 1, stamp=TUESDAY, name="Second")

    result = await _push(client, auth_headers, phone, asset_id, 1, stamp=MONDAY, name="Stale")

    assert result["status"] == "conflict"
    assert result["server_data"]["edit_stamp"] == TUESDAY


async def test_a_stamp_inside_data_cannot_set_the_column(client, auth_headers):
    phone = await _register_device(client, auth_headers, "Phone")
    asset_id = str(uuid.uuid4())
    response = await client.post(
        "/api/v1/sync/push",
        headers=auth_headers,
        json={
            "device_id": phone,
            "changes": [
                {
                    "entity_type": "asset",
                    "id": asset_id,
                    "base_version": 0,
                    "client_updated_at": "2026-11-23T09:00:00Z",
                    "data": {"asset_type": "equipment", "name": "Mower", "edit_stamp": MONDAY},
                }
            ],
        },
    )
    assert response.json()["results"][0]["status"] == "accepted"

    stamp = (await _pulled(client, auth_headers, await _register_device(client, auth_headers), asset_id))["data"][
        "edit_stamp"
    ]
    assert stamp != MONDAY


async def test_pull_advertises_edit_stamps(client, auth_headers):
    device = await _register_device(client, auth_headers)
    pull = await client.post("/api/v1/sync/pull", headers=auth_headers, json={"cursor": None, "device_id": device})
    assert "editStamps" in pull.json()["server_capabilities"]


def test_stamps_sort_by_time_then_counter_then_device():
    t = 1764000000000
    assert format_stamp(t, 0, "b") < format_stamp(t, 1, "a")
    assert format_stamp(t, 9, "z") < format_stamp(t + 1, 0, "a")
    assert format_stamp(t, 0, "a") < format_stamp(t, 0, "b")
    assert is_valid_stamp(format_stamp(t, 0, DEVICE))


def test_malformed_stamps_are_ignored_not_stored():
    for bad in ("", "yesterday", "1764000000000.0.x", "1764000000000.0000.", "1764000000000.0000.a b", "9" * 70):
        assert accept_client_stamp(bad) is None


def test_a_far_future_stamp_is_brought_back_to_now():
    now = datetime(2026, 11, 25, tzinfo=UTC)
    future = format_stamp(int((now + timedelta(days=400)).timestamp() * 1000), 3, DEVICE)
    near = format_stamp(int((now + timedelta(hours=2)).timestamp() * 1000), 0, DEVICE)

    assert accept_client_stamp(future, now) == format_stamp(int(now.timestamp() * 1000), 3, DEVICE)
    # A clock a little fast is normal and left alone.
    assert accept_client_stamp(near, now) == near


async def test_an_accepted_push_says_which_stamp_it_stored(client, auth_headers):
    phone = await _register_device(client, auth_headers, "Phone")
    asset_id = str(uuid.uuid4())

    assert (await _push(client, auth_headers, phone, asset_id, 0, stamp=MONDAY))["edit_stamp"] == MONDAY
    unstamped = await _push(client, auth_headers, phone, asset_id, 1, name="Old app edit")
    assert unstamped["edit_stamp"].endswith("." + SERVER_STAMP_DEVICE)
    deleted = await _push(client, auth_headers, phone, asset_id, 2, stamp=WEDNESDAY, deleted=True)
    assert deleted["edit_stamp"] == WEDNESDAY
