// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/** The phone tag setting as a list: one tag, or several separated by commas
 * (a credential with several tags needs keys that carry all of them). */
export function phoneTags(setting: string): string[] {
  return setting.split(",").map((t) => t.trim()).filter(Boolean);
}

/** The access-controls text the owner pastes into Tailscale's policy file, so
 * phone join keys can carry the tags (Vikunja #216). */
export function tagOwnersSnippet(setting: string): string {
  const lines = phoneTags(setting).map((t) => `  "${t}": ["autogroup:admin"]`);
  return `"tagOwners": {\n${lines.join(",\n")}\n},`;
}
