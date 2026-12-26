// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { apiFetch } from "./client";

/** Where away-from-home access stands (Vikunja #216). */
export interface TailscaleStatus {
  /** off: add-on not running. unreachable: running but not answering.
   * needs_login: the server isn't signed in yet. starting. connected. */
  state: "off" | "unreachable" | "needs_login" | "starting" | "connected";
  auth_url: string | null;
  tailnet_host: string | null;
  tailnet: string | null;
  credential_set: boolean;
  phone_tag: string;
  ready: boolean;
}

export function getTailscaleStatus(): Promise<TailscaleStatus> {
  return apiFetch("/tailscale/status");
}

export function saveTailscaleCredential(client_id: string, client_secret: string): Promise<TailscaleStatus> {
  return apiFetch("/tailscale/credential", { method: "PUT", body: JSON.stringify({ client_id, client_secret }) });
}

export function removeTailscaleCredential(): Promise<TailscaleStatus> {
  return apiFetch("/tailscale/credential", { method: "DELETE" });
}
