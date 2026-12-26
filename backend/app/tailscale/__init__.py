# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
"""Away-from-home access through Tailscale (Vikunja #216).

The optional Tailscale add-on container puts this server on the household's
own Tailscale network (their account; WrinkleByte runs nothing). This package
talks to that container's LocalAPI over a shared unix socket, and to
Tailscale's public API with the owner's OAuth credential to create one-time
join keys for phones. The apps embed Tailscale's client code and use a key to
join, then reach this server by its tailnet name.
"""
