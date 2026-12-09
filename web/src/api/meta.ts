// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { apiFetch } from "./client";

/** GET /api/v1/meta: this server's version and what it supports. */
export interface ServerMeta {
  server_version: string;
  api_version: number;
  capabilities: string[];
}

export function getServerMeta(): Promise<ServerMeta> {
  return apiFetch<ServerMeta>("/meta");
}
