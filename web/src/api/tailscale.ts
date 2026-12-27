// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { apiFetch } from "./client";

/** Where away-from-home access stands (Vikunja #216). */
export interface TailscaleStatus {
  /** unavailable: this setup has no built-in Tailscale. off: not turned on.
   * starting: joining the household's tailnet. error: joining failed.
   * connected. */
  state: "unavailable" | "off" | "starting" | "error" | "connected";
  error: string | null;
  tailnet_host: string | null;
  tailnet: string | null;
  credential_set: boolean;
  tags: string;
  ready: boolean;
}

export function getTailscaleStatus(): Promise<TailscaleStatus> {
  return apiFetch("/tailscale/status");
}

export function saveTailscaleCredential(client_id: string, client_secret: string): Promise<TailscaleStatus> {
  return apiFetch("/tailscale/credential", { method: "PUT", body: JSON.stringify({ client_id, client_secret }) });
}

export function turnOffTailscale(): Promise<TailscaleStatus> {
  return apiFetch("/tailscale/credential", { method: "DELETE" });
}

/** Automatic setup's answer: the status, and what it did to the policy. */
export interface QuickSetupResult extends TailscaleStatus {
  policy_change: "unchanged" | "added" | "replaced";
}

/** Automatic setup: one Tailscale access token, used once and not stored. */
export function quickSetupTailscale(access_token: string, only_trend_tend: boolean): Promise<QuickSetupResult> {
  return apiFetch("/tailscale/quick-setup", { method: "POST", body: JSON.stringify({ access_token, only_trend_tend }) });
}
