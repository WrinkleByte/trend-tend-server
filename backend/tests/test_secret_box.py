# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Secrets kept in the database are encrypted at rest (app/core/secret_box.py)."""

from sqlalchemy import text

from app.config import get_settings
from app.core import secret_box
from app.core.instance_settings import get_or_create_instance_settings


def test_round_trip_and_prefix():
    stored = secret_box.encrypt("relay-secret")
    assert stored.startswith(secret_box.PREFIX)
    assert "relay-secret" not in stored
    assert secret_box.decrypt(stored) == "relay-secret"


def test_value_saved_before_encryption_reads_as_it_is():
    assert secret_box.decrypt("old-plain-value") == "old-plain-value"


def test_a_changed_key_reads_as_missing(monkeypatch):
    stored = secret_box.encrypt("relay-secret")
    monkeypatch.setattr(get_settings(), "secrets_key", "a-completely-different-key-for-this-test")
    assert secret_box.decrypt(stored) is None


async def test_the_database_holds_only_ciphertext(db_session):
    row = await get_or_create_instance_settings(db_session)
    row.smtp_password = "relay-secret"
    row.tailscale_oauth_client_secret = "tskey-client-secret"
    await db_session.commit()

    raw = (
        await db_session.execute(text("SELECT smtp_password, tailscale_oauth_client_secret FROM instance_settings"))
    ).one()
    for value in raw:
        assert value.startswith(secret_box.PREFIX)
        assert "secret" not in value

    db_session.expire_all()
    row = await get_or_create_instance_settings(db_session)
    assert row.smtp_password == "relay-secret"
    assert row.tailscale_oauth_client_secret == "tskey-client-secret"
