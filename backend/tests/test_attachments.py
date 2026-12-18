# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only

import uuid


async def _create_record(client, auth_headers) -> str:
    asset = await client.post(
        "/api/v1/assets", headers=auth_headers, json={"asset_type": "equipment", "name": "Snow Blower"}
    )
    asset_id = asset.json()["id"]
    record = await client.post(
        "/api/v1/maintenance-records",
        headers=auth_headers,
        json={"asset_id": asset_id, "performed_at": "2026-01-15", "category": "repair"},
    )
    return record.json()["id"]


async def _create_fuel_log(client, auth_headers) -> str:
    asset = await client.post(
        "/api/v1/assets",
        headers=auth_headers,
        json={"asset_type": "vehicle", "name": "Family Minivan", "vehicle_details": {"current_mileage": 41500}},
    )
    asset_id = asset.json()["id"]
    fuel_log = await client.post(
        "/api/v1/fuel-logs",
        headers=auth_headers,
        json={"asset_id": asset_id, "performed_at": "2026-01-15", "gallons": "10"},
    )
    return fuel_log.json()["id"]


async def _create_trip_log(client, auth_headers) -> str:
    asset = await client.post(
        "/api/v1/assets",
        headers=auth_headers,
        json={"asset_type": "vehicle", "name": "Family Minivan", "vehicle_details": {"current_mileage": 41500}},
    )
    asset_id = asset.json()["id"]
    trip_log = await client.post(
        "/api/v1/trip-logs",
        headers=auth_headers,
        json={
            "asset_id": asset_id,
            "performed_at": "2026-01-15T09:00:00Z",
            "purpose": "business",
            "start_odometer": "41500.0",
            "end_odometer": "41542.0",
            "distance": "42.0",
        },
    )
    return trip_log.json()["id"]


async def test_upload_attachment_linked_to_record(client, auth_headers):
    record_id = await _create_record(client, auth_headers)

    response = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id},
        files={"file": ("receipt.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )
    assert response.status_code == 201
    attachment = response.json()
    assert attachment["original_filename"] == "receipt.jpg"
    assert attachment["content_type"] == "image/jpeg"
    assert attachment["size_bytes"] == len(b"fake-jpeg-bytes")
    assert attachment["storage_backend"] == "local_disk"
    assert attachment["url"]

    list_response = await client.get(
        "/api/v1/attachments", headers=auth_headers, params={"record_id": record_id}
    )
    assert list_response.status_code == 200
    assert [a["id"] for a in list_response.json()] == [attachment["id"]]

    blob_response = await client.get(f"/api/v1/attachments/{attachment['id']}/blob", headers=auth_headers)
    assert blob_response.status_code == 200
    assert blob_response.content == b"fake-jpeg-bytes"


async def test_upload_attachment_without_record_then_link(client, auth_headers):
    record_id = await _create_record(client, auth_headers)

    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        files={"file": ("odometer.jpg", b"other-bytes", "image/jpeg")},
    )
    attachment_id = upload.json()["id"]

    empty_list = await client.get("/api/v1/attachments", headers=auth_headers, params={"record_id": record_id})
    assert empty_list.json() == []

    link = await client.post(f"/api/v1/attachments/{attachment_id}/link/{record_id}", headers=auth_headers)
    assert link.status_code == 204

    linked_list = await client.get("/api/v1/attachments", headers=auth_headers, params={"record_id": record_id})
    assert [a["id"] for a in linked_list.json()] == [attachment_id]

    unlink = await client.delete(f"/api/v1/attachments/{attachment_id}/link/{record_id}", headers=auth_headers)
    assert unlink.status_code == 204

    after_unlink = await client.get("/api/v1/attachments", headers=auth_headers, params={"record_id": record_id})
    assert after_unlink.json() == []


async def test_delete_attachment_is_soft_delete(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id},
        files={"file": ("receipt.jpg", b"bytes", "image/jpeg")},
    )
    attachment_id = upload.json()["id"]

    delete = await client.delete(f"/api/v1/attachments/{attachment_id}", headers=auth_headers)
    assert delete.status_code == 204

    get_after_delete = await client.get(f"/api/v1/attachments/{attachment_id}", headers=auth_headers)
    assert get_after_delete.status_code == 404


async def test_upload_attachment_with_client_supplied_id(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    client_id = str(uuid.uuid4())

    response = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id, "attachment_id": client_id},
        files={"file": ("receipt.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )
    assert response.status_code == 201
    assert response.json()["id"] == client_id


async def test_retried_upload_with_same_id_is_idempotent(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    client_id = str(uuid.uuid4())

    first = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id, "attachment_id": client_id},
        files={"file": ("receipt.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )
    second = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id, "attachment_id": client_id},
        files={"file": ("receipt.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )
    assert second.status_code == 201
    assert second.json() == first.json()

    list_response = await client.get(
        "/api/v1/attachments", headers=auth_headers, params={"record_id": record_id}
    )
    assert [a["id"] for a in list_response.json()] == [client_id]


async def test_client_supplied_id_does_not_leak_across_households(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    client_id = str(uuid.uuid4())
    await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id, "attachment_id": client_id},
        files={"file": ("receipt.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )

    other_user = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "other-id-collision@example.com",
            "password": "a very good password",
            "display_name": "Other",
            "household_name": "Other House",
        },
    )
    other_headers = {"Authorization": f"Bearer {other_user.json()['access_token']}"}

    response = await client.post(
        "/api/v1/attachments",
        headers=other_headers,
        params={"attachment_id": client_id},
        files={"file": ("other-receipt.jpg", b"other-bytes", "image/jpeg")},
    )
    # A colliding id from another household must not return that household's
    # row (no data leak) and must not be silently accepted as if new either
    # (id is a global primary key) -- a clean conflict response is correct,
    # not a fabricated fresh row under someone else's existing id.
    assert response.status_code == 409


async def test_cannot_upload_attachment_for_another_households_record(client, auth_headers):
    record_id = await _create_record(client, auth_headers)

    other_user = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "other@example.com",
            "password": "a very good password",
            "display_name": "Other",
            "household_name": "Other House",
        },
    )
    other_headers = {"Authorization": f"Bearer {other_user.json()['access_token']}"}

    response = await client.post(
        "/api/v1/attachments",
        headers=other_headers,
        params={"record_id": record_id},
        files={"file": ("receipt.jpg", b"bytes", "image/jpeg")},
    )
    assert response.status_code == 404


async def test_upload_attachment_linked_to_fuel_log(client, auth_headers):
    fuel_log_id = await _create_fuel_log(client, auth_headers)

    response = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"fuel_log_id": fuel_log_id},
        files={"file": ("pump.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )
    assert response.status_code == 201
    attachment = response.json()

    list_response = await client.get(
        "/api/v1/attachments", headers=auth_headers, params={"fuel_log_id": fuel_log_id}
    )
    assert list_response.status_code == 200
    assert [a["id"] for a in list_response.json()] == [attachment["id"]]

    blob_response = await client.get(f"/api/v1/attachments/{attachment['id']}/blob", headers=auth_headers)
    assert blob_response.status_code == 200
    assert blob_response.content == b"fake-jpeg-bytes"


async def test_cannot_upload_attachment_for_another_households_fuel_log(client, auth_headers):
    fuel_log_id = await _create_fuel_log(client, auth_headers)

    other_user = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "other-fuel@example.com",
            "password": "a very good password",
            "display_name": "Other",
            "household_name": "Other House",
        },
    )
    other_headers = {"Authorization": f"Bearer {other_user.json()['access_token']}"}

    response = await client.post(
        "/api/v1/attachments",
        headers=other_headers,
        params={"fuel_log_id": fuel_log_id},
        files={"file": ("pump.jpg", b"bytes", "image/jpeg")},
    )
    assert response.status_code == 404


async def test_upload_attachment_linked_to_trip_log(client, auth_headers):
    trip_log_id = await _create_trip_log(client, auth_headers)

    response = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"trip_log_id": trip_log_id},
        files={"file": ("odometer.jpg", b"fake-jpeg-bytes", "image/jpeg")},
    )
    assert response.status_code == 201
    attachment = response.json()

    list_response = await client.get(
        "/api/v1/attachments", headers=auth_headers, params={"trip_log_id": trip_log_id}
    )
    assert list_response.status_code == 200
    assert [a["id"] for a in list_response.json()] == [attachment["id"]]

    blob_response = await client.get(f"/api/v1/attachments/{attachment['id']}/blob", headers=auth_headers)
    assert blob_response.status_code == 200
    assert blob_response.content == b"fake-jpeg-bytes"


async def test_cannot_upload_attachment_for_another_households_trip_log(client, auth_headers):
    trip_log_id = await _create_trip_log(client, auth_headers)

    other_user = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "other-trip@example.com",
            "password": "a very good password",
            "display_name": "Other",
            "household_name": "Other House",
        },
    )
    other_headers = {"Authorization": f"Bearer {other_user.json()['access_token']}"}

    response = await client.post(
        "/api/v1/attachments",
        headers=other_headers,
        params={"trip_log_id": trip_log_id},
        files={"file": ("odometer.jpg", b"bytes", "image/jpeg")},
    )
    assert response.status_code == 404


async def test_list_attachments_requires_exactly_one_entity_id(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    fuel_log_id = await _create_fuel_log(client, auth_headers)

    no_params = await client.get("/api/v1/attachments", headers=auth_headers)
    assert no_params.status_code == 400

    both_params = await client.get(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"record_id": record_id, "fuel_log_id": fuel_log_id},
    )
    assert both_params.status_code == 400


# --- Blob serving must not let an upload execute on our origin (review S3) ---
#
# content_type is whatever the uploading client claimed; it is never sniffed
# or validated on the way in. Echoing it back unchecked turned "can upload a
# file" into stored XSS on the API's own origin -- which the web app shares,
# while keeping its tokens in localStorage.


async def test_html_attachment_is_not_served_as_renderable_html(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        f"/api/v1/attachments?record_id={record_id}",
        headers=auth_headers,
        files={"file": ("payload.html", b"<script>alert(1)</script>", "text/html")},
    )
    assert upload.status_code == 201

    blob = await client.get(f"/api/v1/attachments/{upload.json()['id']}/blob", headers=auth_headers)
    assert blob.status_code == 200
    # The bytes are still returned intact -- this is about how they're typed.
    assert blob.content == b"<script>alert(1)</script>"
    assert blob.headers["content-type"].startswith("application/octet-stream")
    assert blob.headers["content-disposition"].startswith("attachment")
    assert blob.headers["x-content-type-options"] == "nosniff"


async def test_svg_attachment_is_not_served_inline(client, auth_headers):
    # SVG is an image by extension but an XML document that can carry
    # <script>, so it must be treated as a download, not an image.
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        f"/api/v1/attachments?record_id={record_id}",
        headers=auth_headers,
        files={"file": ("x.svg", b"<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml")},
    )
    blob = await client.get(f"/api/v1/attachments/{upload.json()['id']}/blob", headers=auth_headers)
    assert blob.headers["content-type"].startswith("application/octet-stream")
    assert blob.headers["content-disposition"].startswith("attachment")


async def test_real_photo_still_renders_inline(client, auth_headers):
    # The mitigation must not break the actual use case: receipt and
    # odometer photos are shown in-app, not downloaded.
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        f"/api/v1/attachments?record_id={record_id}",
        headers=auth_headers,
        files={"file": ("receipt.jpg", b"\xff\xd8\xff\xe0 not really a jpeg", "image/jpeg")},
    )
    blob = await client.get(f"/api/v1/attachments/{upload.json()['id']}/blob", headers=auth_headers)
    assert blob.headers["content-type"].startswith("image/jpeg")
    assert blob.headers["content-disposition"].startswith("inline")


async def test_filename_cannot_inject_content_disposition_directives(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        f"/api/v1/attachments?record_id={record_id}",
        headers=auth_headers,
        files={"file": ('ev"il.txt', b"data", "text/plain")},
    )
    blob = await client.get(f"/api/v1/attachments/{upload.json()['id']}/blob", headers=auth_headers)
    disposition = blob.headers["content-disposition"]
    assert disposition.count('"') == 2, disposition


# --- Upload size cap (review S8) ---


async def test_oversized_upload_is_rejected(client, auth_headers):
    from app.api.v1.attachments import MAX_ATTACHMENT_BYTES

    record_id = await _create_record(client, auth_headers)
    too_big = b"x" * (MAX_ATTACHMENT_BYTES + 1024)
    response = await client.post(
        f"/api/v1/attachments?record_id={record_id}",
        headers=auth_headers,
        files={"file": ("huge.bin", too_big, "application/octet-stream")},
    )
    assert response.status_code == 413


async def test_link_and_unlink_attachment(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        files={"file": ("receipt.jpg", b"bytes", "image/jpeg")},
    )
    attachment_id = upload.json()["id"]

    link = await client.post(f"/api/v1/attachments/{attachment_id}/link/{record_id}", headers=auth_headers)
    assert link.status_code == 204
    linked = await client.get("/api/v1/attachments", headers=auth_headers, params={"record_id": record_id})
    assert [a["id"] for a in linked.json()] == [attachment_id]

    unlink = await client.delete(
        f"/api/v1/attachments/{attachment_id}/link/{record_id}", headers=auth_headers
    )
    assert unlink.status_code == 204
    unlinked = await client.get("/api/v1/attachments", headers=auth_headers, params={"record_id": record_id})
    assert unlinked.json() == []


async def test_cannot_link_another_households_attachment_or_record(client, auth_headers):
    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        files={"file": ("receipt.jpg", b"bytes", "image/jpeg")},
    )
    attachment_id = upload.json()["id"]

    other_user = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "other-link@example.com",
            "password": "a very good password",
            "display_name": "Other",
            "household_name": "Other House",
        },
    )
    other_headers = {"Authorization": f"Bearer {other_user.json()['access_token']}"}
    other_record_id = await _create_record(client, other_headers)
    other_upload = await client.post(
        "/api/v1/attachments",
        headers=other_headers,
        files={"file": ("other-receipt.jpg", b"other-bytes", "image/jpeg")},
    )
    other_attachment_id = other_upload.json()["id"]

    # Every cross-household pairing of {attachment, record} x {link, unlink}
    # must 404, whichever side of the pair belongs to the caller's own
    # household -- a real attacker only needs to guess/know one id from
    # their own household and one from a target household.
    assert (
        await client.post(f"/api/v1/attachments/{attachment_id}/link/{other_record_id}", headers=auth_headers)
    ).status_code == 404
    assert (
        await client.post(f"/api/v1/attachments/{other_attachment_id}/link/{record_id}", headers=auth_headers)
    ).status_code == 404

    # Attach it for real in household A, then confirm household B can't sever
    # that link either -- this is the exact bug #207 reported: unlink_attachment
    # ran the delete filtered only on the two path UUIDs, with no household
    # check, so anyone who knew (or brute-forced) this pair could sever
    # another household's attachment link.
    link = await client.post(f"/api/v1/attachments/{attachment_id}/link/{record_id}", headers=auth_headers)
    assert link.status_code == 204

    assert (
        await client.delete(f"/api/v1/attachments/{attachment_id}/link/{record_id}", headers=other_headers)
    ).status_code == 404
    still_linked = await client.get(
        "/api/v1/attachments", headers=auth_headers, params={"record_id": record_id}
    )
    assert [a["id"] for a in still_linked.json()] == [attachment_id]


async def test_blob_whose_file_is_missing_is_404_not_500(client, auth_headers):
    from app.storage.factory import get_storage_backend

    record_id = await _create_record(client, auth_headers)
    upload = await client.post(
        f"/api/v1/attachments?record_id={record_id}",
        headers=auth_headers,
        files={"file": ("car.jpg", b"\xff\xd8\xff", "image/jpeg")},
    )
    assert upload.status_code == 201
    key = upload.json()["url"].rsplit("/blob/", 1)[1]
    await get_storage_backend().delete(key)

    blob = await client.get(f"/api/v1/attachments/{upload.json()['id']}/blob", headers=auth_headers)
    assert blob.status_code == 404
    assert blob.json()["detail"] == "Attachment file is missing"


async def test_library_document_on_any_asset_type_round_trips_web_and_phones(client, auth_headers):
    """An asset's Library (owner, 2026-12-17): manuals and receipts on every asset
    type, not only valuables. The web app and the phones both use linked_asset_id
    (the AssetAttachment table), so a document added on one shows on the other, and
    a deletion reaches phones through sync as a deleted attachment."""
    for asset_type in ("vehicle", "equipment", "property", "valuable"):
        asset = await client.post(
            "/api/v1/assets", headers=auth_headers, json={"asset_type": asset_type, "name": f"Library {asset_type}"}
        )
        asset_id = asset.json()["id"]

        upload = await client.post(
            "/api/v1/attachments",
            headers=auth_headers,
            params={"linked_asset_id": asset_id},
            files={"file": ("owners-manual.pdf", b"%PDF-1.4 manual", "application/pdf")},
        )
        assert upload.status_code == 201, asset_type
        doc_id = upload.json()["id"]

        listed = await client.get("/api/v1/attachments", headers=auth_headers, params={"linked_asset_id": asset_id})
        assert [a["id"] for a in listed.json()] == [doc_id], asset_type
        blob = await client.get(f"/api/v1/attachments/{doc_id}/blob", headers=auth_headers)
        assert blob.content == b"%PDF-1.4 manual"

        # Not the profile photo: that is asset_id, a different slot.
        asset_after = await client.get(f"/api/v1/assets/{asset_id}", headers=auth_headers)
        assert asset_after.json().get("photo_attachment_id") is None

        assert (await client.delete(f"/api/v1/attachments/{doc_id}", headers=auth_headers)).status_code == 204
        listed = await client.get("/api/v1/attachments", headers=auth_headers, params={"linked_asset_id": asset_id})
        assert listed.json() == [], asset_type

        device = await client.post(
            "/api/v1/sync/devices", headers=auth_headers, json={"platform": "android", "device_name": f"Phone {asset_type}"}
        )
        pull = await client.post(
            "/api/v1/sync/pull", headers=auth_headers, json={"cursor": None, "device_id": device.json()["id"]}
        )
        change = next(c for c in pull.json()["changes"] if c["id"] == doc_id)
        assert change["entity_type"] == "attachment"
        assert change["deleted"] is True


async def _register_device(client, auth_headers, name="Phone") -> str:
    response = await client.post(
        "/api/v1/sync/devices", headers=auth_headers, json={"platform": "ios", "device_name": name}
    )
    return response.json()["id"]


async def test_a_file_can_stay_on_the_server_only(client, auth_headers):
    """sync_to_devices (owner, 2026-12-18: some PDFs are enormous). Off: the web app
    still lists it, and phones see it in sync as not for them, so they drop it."""
    asset = await client.post("/api/v1/assets", headers=auth_headers, json={"asset_type": "vehicle", "name": "Truck"})
    asset_id = asset.json()["id"]
    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"linked_asset_id": asset_id, "sync_to_devices": "false"},
        files={"file": ("service-manual.pdf", b"%PDF-1.4 big", "application/pdf")},
    )
    assert upload.status_code == 201
    doc = upload.json()
    assert doc["sync_to_devices"] is False

    listed = await client.get("/api/v1/attachments", headers=auth_headers, params={"linked_asset_id": asset_id})
    assert [(a["id"], a["sync_to_devices"]) for a in listed.json()] == [(doc["id"], False)]

    device = await _register_device(client, auth_headers)
    pull = await client.post("/api/v1/sync/pull", headers=auth_headers, json={"cursor": None, "device_id": device})
    change = next(c for c in pull.json()["changes"] if c["id"] == doc["id"])
    assert change["data"]["sync_to_devices"] is False

    on = await client.patch(f"/api/v1/attachments/{doc['id']}", headers=auth_headers, json={"sync_to_devices": True})
    assert on.status_code == 200
    assert on.json()["sync_to_devices"] is True
    assert on.json()["version"] == doc["version"] + 1

    # Unchanged: no new version for phones to pull.
    again = await client.patch(f"/api/v1/attachments/{doc['id']}", headers=auth_headers, json={"sync_to_devices": True})
    assert again.json()["version"] == on.json()["version"]


async def test_uploads_sync_to_phones_by_default(client, auth_headers):
    asset = await client.post("/api/v1/assets", headers=auth_headers, json={"asset_type": "vehicle", "name": "Car"})
    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"linked_asset_id": asset.json()["id"]},
        files={"file": ("manual.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert upload.json()["sync_to_devices"] is True


async def test_an_older_app_pushing_a_whole_row_keeps_the_choice(client, auth_headers):
    asset = await client.post("/api/v1/assets", headers=auth_headers, json={"asset_type": "vehicle", "name": "Van"})
    upload = await client.post(
        "/api/v1/attachments",
        headers=auth_headers,
        params={"linked_asset_id": asset.json()["id"], "sync_to_devices": "false"},
        files={"file": ("manual.pdf", b"%PDF-1.4", "application/pdf")},
    )
    doc = upload.json()
    device = await _register_device(client, auth_headers, "Old phone")
    pull = await client.post("/api/v1/sync/pull", headers=auth_headers, json={"cursor": None, "device_id": device})
    data = dict(next(c for c in pull.json()["changes"] if c["id"] == doc["id"])["data"])
    data.pop("sync_to_devices")
    data.pop("updated_by_user_id", None)
    data["original_filename"] = "renamed.pdf"
    push = await client.post(
        "/api/v1/sync/push",
        headers=auth_headers,
        json={
            "device_id": device,
            "changes": [
                {
                    "entity_type": "attachment",
                    "id": doc["id"],
                    "base_version": doc["version"],
                    "client_updated_at": "2026-12-18T00:00:00Z",
                    "data": data,
                }
            ],
        },
    )
    assert push.status_code == 200, push.text
    after = await client.get(f"/api/v1/attachments/{doc['id']}", headers=auth_headers)
    assert after.json()["original_filename"] == "renamed.pdf"
    assert after.json()["sync_to_devices"] is False


async def test_meta_lists_attachment_sync_choice(client):
    meta = await client.get("/api/v1/meta")
    assert "attachment_sync_choice" in meta.json()["capabilities"]
