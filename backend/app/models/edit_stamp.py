# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Edit stamps: when a synced row was really edited, and on which device (Vikunja #198).

`updated_at` is when the *server* accepted a change, which is what pull cursors need.
It is the wrong thing to resolve a conflict with: an edit made offline on Monday and
pushed on Friday is stamped Friday, so it beats an edit another device made on
Wednesday. An edit stamp is written where the edit happens and carried unchanged by
every device and server that passes the row on.

Format: ``<13-digit epoch ms>.<4-digit counter>.<device id>``, for example
``1764088098907.0000.3f2c...``. Fixed width up to the device id, so comparing two
stamps as plain strings orders them by time, then counter, then device: a hybrid
logical clock. The counter lets a device whose clock is behind still write a stamp
that sorts after the one it edited on top of; the device id breaks exact ties the
same way everywhere, so two copies always agree on a winner.

Writes that don't bring a stamp (the web app, older phones, imports) get one made
here from the server's clock, through the column's default/onupdate, which is
exactly today's behaviour for them.
"""

import re
from datetime import UTC, datetime, timedelta

# Stored stamps are short; the bound only stops a client parking junk in the column.
EDIT_STAMP_MAX_LENGTH = 64
SERVER_STAMP_DEVICE = "server"

_STAMP_RE = re.compile(r"^(\d{13})\.(\d{4})\.([A-Za-z0-9-]{1,40})$")

# A phone whose clock is set years ahead would otherwise win every conflict until
# that date. Anything further ahead than this is brought back to the server's now.
MAX_FUTURE_SKEW = timedelta(days=1)


def format_stamp(epoch_ms: int, counter: int, device: str) -> str:
    return f"{epoch_ms:013d}.{counter:04d}.{device}"


def server_stamp(at: datetime | None = None) -> str:
    moment = at or datetime.now(UTC)
    return format_stamp(int(moment.timestamp() * 1000), 0, SERVER_STAMP_DEVICE)


def new_server_stamp() -> str:
    """Zero-argument on purpose: SQLAlchemy hands a one-argument column default its
    execution context, which server_stamp would take for a datetime."""
    return server_stamp()


def is_valid_stamp(stamp: str | None) -> bool:
    return stamp is not None and _STAMP_RE.match(stamp) is not None


def accept_client_stamp(stamp: str | None, now: datetime | None = None) -> str | None:
    """The stamp to store for a pushed change, or None to let the column make one.

    A malformed stamp is ignored rather than rejected: the edit itself is fine, and an
    old or odd client must keep syncing. A far-future stamp keeps its device id but is
    brought back to now, so it still sorts after anything stamped before it.
    """
    if stamp is None:
        return None
    match = _STAMP_RE.match(stamp)
    if match is None:
        return None
    moment = now or datetime.now(UTC)
    limit_ms = int((moment + MAX_FUTURE_SKEW).timestamp() * 1000)
    epoch_ms = int(match.group(1))
    if epoch_ms > limit_ms:
        return format_stamp(int(moment.timestamp() * 1000), int(match.group(2)), match.group(3))
    return stamp
