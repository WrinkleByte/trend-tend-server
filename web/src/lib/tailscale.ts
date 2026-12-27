// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/** The tags setting as a list: one tag, or several separated by commas (a
 * credential with several tags needs keys that carry all of them). */
export function tailscaleTags(setting: string): string[] {
  return setting.split(",").map((t) => t.trim()).filter(Boolean);
}

/** The whole access policy for a Tailscale account used only for Trend &
 * Tend (Vikunja #216): defines the tag, and lets the phones reach the
 * server's sync port and nothing else. Pasted over Tailscale's default
 * policy, which lets every device reach every other. */
export function trendTendPolicy(setting: string): string {
  const tags = tailscaleTags(setting);
  const j = (v: unknown) => JSON.stringify(v).replace(/,/g, ", ").replace(/":/g, '": ');
  const owners = tags.map((t) => `    ${j(t)}: ${j(["autogroup:admin"])}`).join(",\n");
  const rule = j({ action: "accept", src: tags, dst: tags.map((t) => `${t}:80`) });
  return `{\n  "tagOwners": {\n${owners}\n  },\n  "acls": [\n    ${rule}\n  ]\n}`;
}

/** For an account also used for other things: just the line that defines the
 * tag, to add inside the existing policy. */
export function tagOwnersSnippet(setting: string): string {
  const lines = tailscaleTags(setting).map((t) => `  "${t}": ["autogroup:admin"]`);
  return `"tagOwners": {\n${lines.join(",\n")}\n},`;
}

/** Tailscale's own pages each setup step opens. */
export const TAILSCALE_PAGES = {
  signUp: "https://login.tailscale.com/start",
  accessControls: "https://login.tailscale.com/admin/acls/file",
  trustCredentials: "https://login.tailscale.com/admin/settings/trust-credentials",
  machines: "https://login.tailscale.com/admin/machines",
  keys: "https://login.tailscale.com/admin/settings/keys",
};
