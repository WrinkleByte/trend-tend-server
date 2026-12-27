// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { apiFetch } from "./client";

/** GET /api/v1/meta: this server's version and what it supports. */
export interface ServerMeta {
  server_version: string;
  api_version: number;
  capabilities: string[];
  /** Optional web pages turned on by the server's operator (absent on servers
   * before 1.14.0). */
  web_features?: string[];
}

export function getServerMeta(): Promise<ServerMeta> {
  return apiFetch<ServerMeta>("/meta");
}
