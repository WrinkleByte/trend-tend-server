# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Locations: any asset can be at a property, and properties nest (a shed at a house).

Asset.location_asset_id is the field; a property's parent (property_details.parent_asset_id)
and a valuable's linked property (valuable_details.linked_property_asset_id) are the older
fields that meant the same thing, kept in step for apps that only know those.
"""

import uuid

API = "/api/v1"


async def _create(client, headers, asset_type: str, name: str, **extra) -> dict:
    response = await client.post(
        f"{API}/assets",
        headers=headers,
        json={"asset_type": asset_type, "name": name, **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _get(client, headers, asset_id: str) -> dict:
    return (await client.get(f"{API}/assets/{asset_id}", headers=headers)).json()


async def test_assets_can_be_at_nested_properties(client, auth_headers):
    house = await _create(
        client,
        auth_headers,
        "property",
        "22 Stagecoach Road",
        property_details={"address": "22 Stagecoach Road"},
    )
    shed = await _create(
        client,
        auth_headers,
        "property",
        "Shed",
        location_asset_id=house["id"],
        property_details={},
    )
    mower = await _create(
        client, auth_headers, "equipment", "Mower", location_asset_id=shed["id"]
    )
    car = await _create(
        client, auth_headers, "vehicle", "Golf", location_asset_id=house["id"]
    )

    assert mower["location_asset_id"] == shed["id"]
    assert car["location_asset_id"] == house["id"]
    # A property's location is also its parent, for apps that only know that field.
    assert shed["location_asset_id"] == house["id"]
    assert shed["property_details"]["parent_asset_id"] == house["id"]

    listed = {
        a["name"]: a["location_asset_id"]
        for a in (await client.get(f"{API}/assets", headers=auth_headers)).json()
    }
    assert listed == {
        "22 Stagecoach Road": None,
        "Shed": house["id"],
        "Mower": shed["id"],
        "Golf": house["id"],
    }


async def test_a_property_without_details_still_tells_older_apps_its_parent(
    client, auth_headers
):
    house = await _create(client, auth_headers, "property", "House")
    shed = await _create(
        client, auth_headers, "property", "Shed", location_asset_id=house["id"]
    )
    assert shed["property_details"]["parent_asset_id"] == house["id"]
    ring = await _create(
        client, auth_headers, "valuable", "Ring", location_asset_id=house["id"]
    )
    assert ring["valuable_details"]["linked_property_asset_id"] == house["id"]


async def test_a_home_system_is_a_location_too(client, auth_headers):
    # Households use Home System for the house itself; the old "Located at" offered it.
    house = await _create(client, auth_headers, "home_system", "My Stage Coach")
    tv = await _create(
        client, auth_headers, "valuable", "TV", location_asset_id=house["id"]
    )
    assert tv["location_asset_id"] == house["id"]


async def test_moving_and_clearing_a_location(client, auth_headers):
    house = await _create(client, auth_headers, "property", "House")
    garage = await _create(client, auth_headers, "property", "Garage")
    ring = await _create(
        client,
        auth_headers,
        "valuable",
        "Ring",
        location_asset_id=house["id"],
        valuable_details={},
    )
    assert ring["valuable_details"]["linked_property_asset_id"] == house["id"]

    moved = (
        await client.patch(
            f"{API}/assets/{ring['id']}",
            headers=auth_headers,
            json={"location_asset_id": garage["id"]},
        )
    ).json()
    assert moved["location_asset_id"] == garage["id"]
    assert moved["valuable_details"]["linked_property_asset_id"] == garage["id"]

    # Leaving the key out leaves it where it is.
    renamed = (
        await client.patch(
            f"{API}/assets/{ring['id']}",
            headers=auth_headers,
            json={"name": "Grandma's ring"},
        )
    ).json()
    assert renamed["location_asset_id"] == garage["id"]

    cleared = (
        await client.patch(
            f"{API}/assets/{ring['id']}",
            headers=auth_headers,
            json={"location_asset_id": None},
        )
    ).json()
    assert cleared["location_asset_id"] is None
    assert cleared["valuable_details"]["linked_property_asset_id"] is None


async def test_an_older_web_app_sets_the_location_through_the_old_fields(
    client, auth_headers
):
    house = await _create(client, auth_headers, "property", "House")
    # Web 1.13 sets a valuable's "Located at" in valuable_details and knows no location field.
    tv = await _create(
        client,
        auth_headers,
        "valuable",
        "TV",
        valuable_details={"linked_property_asset_id": house["id"]},
    )
    assert tv["location_asset_id"] == house["id"]
    shed = await _create(
        client,
        auth_headers,
        "property",
        "Shed",
        property_details={"parent_asset_id": house["id"]},
    )
    assert shed["location_asset_id"] == house["id"]

    # And saving the form again (the old field still set) doesn't move it.
    saved = (
        await client.patch(
            f"{API}/assets/{tv['id']}",
            headers=auth_headers,
            json={
                "name": "Big TV",
                "valuable_details": {"linked_property_asset_id": house["id"]},
            },
        )
    ).json()
    assert saved["location_asset_id"] == house["id"]


async def test_a_location_must_be_a_property_and_cannot_loop(client, auth_headers):
    house = await _create(client, auth_headers, "property", "House")
    shed = await _create(
        client, auth_headers, "property", "Shed", location_asset_id=house["id"]
    )
    car = await _create(client, auth_headers, "vehicle", "Car")

    async def problem(asset_id: str, location: str) -> str:
        response = await client.patch(
            f"{API}/assets/{asset_id}",
            headers=auth_headers,
            json={"location_asset_id": location},
        )
        assert response.status_code == 422, response.text
        return response.json()["detail"]

    assert await problem(car["id"], car["id"]) == "An asset can't be its own location"
    assert await problem(house["id"], car["id"]) == "A location must be a property"
    assert (
        await problem(house["id"], shed["id"])
        == "A property can't be inside a property that is inside it"
    )
    assert await problem(car["id"], str(uuid.uuid4())) == "Location not found"


async def test_another_households_property_is_not_a_location(client, auth_headers):
    other = await client.post(
        f"{API}/auth/register",
        json={
            "email": "bob@example.com",
            "password": "correct horse battery staple",
            "display_name": "Bob",
            "household_name": "Bob's",
        },
    )
    bobs_house = await _create(
        client,
        {"Authorization": f"Bearer {other.json()['access_token']}"},
        "property",
        "Bob's house",
    )
    response = await client.post(
        f"{API}/assets",
        headers=auth_headers,
        json={
            "asset_type": "vehicle",
            "name": "Car",
            "location_asset_id": bobs_house["id"],
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Location not found"


async def _device(client, headers, name: str) -> str:
    response = await client.post(
        f"{API}/sync/devices",
        headers=headers,
        json={"platform": "ios", "device_name": name},
    )
    assert response.status_code == 201
    return response.json()["id"]


async def _push(
    client, headers, device: str, asset_id: str, base_version: int, data: dict
) -> dict:
    response = await client.post(
        f"{API}/sync/push",
        headers=headers,
        json={
            "device_id": device,
            "changes": [
                {
                    "entity_type": "asset",
                    "id": asset_id,
                    "base_version": base_version,
                    "client_updated_at": "2026-12-23T00:00:00Z",
                    "data": data,
                }
            ],
        },
    )
    assert response.status_code == 200
    return response.json()["results"][0]


async def _pulled(client, headers, device: str, asset_id: str) -> dict:
    pull = await client.post(
        f"{API}/sync/pull", headers=headers, json={"cursor": None, "device_id": device}
    )
    return next(c for c in pull.json()["changes"] if c["id"] == asset_id)["data"]


async def test_locations_sync_and_older_phones_keep_them(client, auth_headers):
    new_phone = await _device(client, auth_headers, "New phone")
    old_phone = await _device(client, auth_headers, "Old phone")
    house, shed, mower = (str(uuid.uuid4()) for _ in range(3))

    assert (
        await _push(
            client,
            auth_headers,
            new_phone,
            house,
            0,
            {"asset_type": "property", "name": "House", "property_details": {}},
        )
    )["status"] == "accepted"
    result = await _push(
        client,
        auth_headers,
        new_phone,
        shed,
        0,
        {
            "asset_type": "property",
            "name": "Shed",
            "location_asset_id": house,
            "property_details": {"parent_asset_id": house},
        },
    )
    assert result["status"] == "accepted"
    assert (
        await _push(
            client,
            auth_headers,
            new_phone,
            mower,
            0,
            {"asset_type": "equipment", "name": "Mower", "location_asset_id": shed},
        )
    )["status"] == "accepted"

    pulled = await _pulled(client, auth_headers, old_phone, mower)
    assert pulled["location_asset_id"] == shed
    assert (await _pulled(client, auth_headers, old_phone, shed))["property_details"][
        "parent_asset_id"
    ] == house

    # A phone from before locations edits the mower: it doesn't send the field at all.
    assert (
        await _push(
            client,
            auth_headers,
            old_phone,
            mower,
            1,
            {"asset_type": "equipment", "name": "Ride-on mower"},
        )
    )["status"] == "accepted"
    assert (await _pulled(client, auth_headers, new_phone, mower))[
        "location_asset_id"
    ] == shed

    # ...and moves the shed's parent the only way it knows: the shed follows.
    garage = str(uuid.uuid4())
    await _push(
        client,
        auth_headers,
        old_phone,
        garage,
        0,
        {"asset_type": "property", "name": "Garage", "property_details": {}},
    )
    result = await _push(
        client,
        auth_headers,
        old_phone,
        shed,
        1,
        {
            "asset_type": "property",
            "name": "Shed",
            "property_details": {"parent_asset_id": garage},
        },
    )
    assert result["status"] == "accepted"
    assert (await _pulled(client, auth_headers, new_phone, shed))[
        "location_asset_id"
    ] == garage


async def test_sync_rejects_a_location_loop(client, auth_headers):
    phone = await _device(client, auth_headers, "Phone")
    house, shed = str(uuid.uuid4()), str(uuid.uuid4())
    await _push(
        client,
        auth_headers,
        phone,
        house,
        0,
        {"asset_type": "property", "name": "House", "property_details": {}},
    )
    await _push(
        client,
        auth_headers,
        phone,
        shed,
        0,
        {
            "asset_type": "property",
            "name": "Shed",
            "location_asset_id": house,
            "property_details": {},
        },
    )

    result = await _push(
        client,
        auth_headers,
        phone,
        house,
        1,
        {
            "asset_type": "property",
            "name": "House",
            "location_asset_id": shed,
            "property_details": {},
        },
    )
    assert result["status"] == "rejected"
    assert result["reason"] == "invalid_reference"


async def test_the_server_says_it_knows_locations(client):
    meta = (await client.get(f"{API}/meta")).json()
    assert "asset_locations" in meta["capabilities"]


async def test_web_locations_setting_is_reported_in_meta(client, monkeypatch):
    # WEB_LOCATIONS only turns the web pages on; the API keeps the capability either way.
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "web_locations", False)
    off = (await client.get("/api/v1/meta")).json()
    assert off["web_features"] == [] and "asset_locations" in off["capabilities"]
    monkeypatch.setattr(get_settings(), "web_locations", True)
    on = (await client.get("/api/v1/meta")).json()
    assert on["web_features"] == ["locations"]
