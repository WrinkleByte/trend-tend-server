# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Encryption for the few secrets the server keeps in its database.

The SMTP password and the Tailscale credential are stored encrypted, so a
copy of the database alone (a backup, a dump someone was sent for support)
doesn't give them away. The key comes from SECRETS_KEY, which the all-in-one
image generates once and keeps in /data/secrets.env next to JWT_SECRET; a
setup that never sets it falls back to JWT_SECRET.

Values are stored as "enc:v1:<Fernet token>". A value without that prefix is
one saved before encryption existed and is read as it is (the migration that
added this encrypts them). A value that can't be decrypted, because the key
changed, reads as missing: the owner enters it again in Settings, and the
log says why.
"""

import base64
import logging
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import Text
from sqlalchemy.types import TypeDecorator

from app.config import get_settings

log = logging.getLogger(__name__)

PREFIX = "enc:v1:"


@lru_cache
def _fernet_for(secret: str) -> Fernet:
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"trend-tend secret box v1").derive(
        secret.encode("utf-8")
    )
    return Fernet(base64.urlsafe_b64encode(key))


def _fernet() -> Fernet:
    settings = get_settings()
    return _fernet_for(settings.secrets_key or settings.jwt_secret)


def encrypt(value: str) -> str:
    return PREFIX + _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt(stored: str) -> str | None:
    """The plain value, or None when it can't be decrypted with this key."""
    if not stored.startswith(PREFIX):
        return stored
    try:
        return _fernet().decrypt(stored[len(PREFIX) :].encode("ascii")).decode("utf-8")
    except InvalidToken:
        log.error(
            "A secret stored in the database can't be decrypted: SECRETS_KEY (or JWT_SECRET) "
            "changed since it was saved. Enter it again in Settings."
        )
        return None


class EncryptedString(TypeDecorator[str]):
    """A text column whose value is encrypted at rest (see the module docstring)."""

    impl = Text
    cache_ok = True

    def process_bind_param(self, value: str | None, dialect: object) -> str | None:
        if value is None or value.startswith(PREFIX):
            return value
        return encrypt(value)

    def process_result_value(self, value: str | None, dialect: object) -> str | None:
        if value is None:
            return None
        return decrypt(value)
