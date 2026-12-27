// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/** One release of the server, for Help & About's "What's new". */
export interface Release {
  version: string;
  /** Published, yyyy-mm-dd. */
  date: string;
  /** The release notes' one-line summary. */
  summary: string;
}

/**
 * Newest first. Each version PR adds its line here, with the summary from its
 * GitHub release (RELEASING.md step 2). changelog.test.ts fails while the top
 * entry doesn't match the version in package.json, so it can't be forgotten.
 */
export const CHANGELOG: Release[] = [
  {
    version: "1.15.1",
    date: "2026-12-27",
    summary:
      "Away-from-home setup is now automatic: paste one Tailscale access token and the server sets up its access and credential itself (the manual steps are still there), and the Ready page explains what to do on each phone.",
  },
  {
    version: "1.15.0",
    date: "2026-12-27",
    summary:
      "Sync away from home: phones sync from anywhere through your household's own free Tailscale account, built into the server with a guided setup. Locations for properties and what's at each one, stored secrets encrypted, and the web app reloads itself after an update.",
  },
  {
    version: "1.13.1",
    date: "2026-12-23",
    summary:
      "Restoring a backup brings back everything in it: trips, Library documents, every photo, map locations, service specs and settings, checked by a full backup-and-restore test.",
  },
  {
    version: "1.13.0",
    date: "2026-12-23",
    summary:
      "The web app in German, Spanish, French, Italian, Dutch, Brazilian Portuguese and Japanese, and a Regional settings page for language, units, currency and fuel economy.",
  },
  {
    version: "1.12.1",
    date: "2026-12-22",
    summary:
      "Metric and UK units everywhere on the web, with L/100 km as an option, and fill-ups in litres saved correctly. Export now includes every file, Library documents and trip photos too.",
  },
  {
    version: "1.12.0",
    date: "2026-12-18",
    summary:
      "Each Library is a file browser: search, PDFs or photos, sort, total size, and a choice per file of whether it goes to your phones. Files over 20 MB ask first.",
  },
  {
    version: "1.11.1",
    date: "2026-12-18",
    summary: "PDFs in a Library open in the browser instead of downloading as an unnamed file.",
  },
  {
    version: "1.11.0",
    date: "2026-12-18",
    summary:
      "Every vehicle, piece of equipment, home and valuable has a Library for its manuals, receipts and warranties, shared with your phones. Vehicles can log a fuel filter change.",
  },
  {
    version: "1.10.0",
    date: "2026-12-16",
    summary:
      "Fuel logs show each fill-up's economy and how it compares with the last, and adding a fill-up shows a scorecard: distance, cost per mile, the change from last time, and a cheer for a new best.",
  },
  {
    version: "1.9.0",
    date: "2026-12-14",
    summary:
      "A currency for the whole household: owners set it in the apps, and the web app shows money in it.",
  },
  {
    version: "1.8.0",
    date: "2026-12-09",
    summary:
      "A Help & About page in the web app: this server's version, what's new, help links and the apps.",
  },
  {
    version: "1.7.0",
    date: "2026-12-08",
    summary:
      "Edits made on two devices now resolve by when they were really made, and the server supports phone-to-phone sync in the apps (experimental).",
  },
  {
    version: "1.6.4",
    date: "2026-12-08",
    summary:
      "A tidier household page on the web, and removing a member now asks first.",
  },
  {
    version: "1.6.3",
    date: "2026-11-23",
    summary:
      "Equipment can record an odometer instead of hours at a fill-up, equipment fill-ups are on the web, and the fill-up map puts each station's pin on the station.",
  },
  {
    version: "1.6.2",
    date: "2026-11-23",
    summary:
      "A household owner can delete a family member's revoked pairing code, and the pairing-code lists are tidier.",
  },
  {
    version: "1.6.1",
    date: "2026-11-23",
    summary:
      "Clearing a saved service spec works again from the current apps, and the web service form shows the equipment and home fields.",
  },
  {
    version: "1.6.0",
    date: "2026-11-22",
    summary:
      "Service Defaults for every asset, and brands that stick.",
  },
  {
    version: "1.5.0",
    date: "2026-11-19",
    summary:
      "Costs and fuel on the web, matching the apps.",
  },
  {
    version: "1.4.2",
    date: "2026-11-17",
    summary:
      "A clearer device list on the web Household page.",
  },
  {
    version: "1.4.1",
    date: "2026-11-17",
    summary:
      "An asset's details now always match its type when syncing, and valuables' details sync.",
  },
  {
    version: "1.4.0",
    date: "2026-11-15",
    summary:
      "See who you are in a household and change your own name, and a way for the apps to ask what this server supports.",
  },
  {
    version: "1.3.0",
    date: "2026-11-15",
    summary:
      "A new web app layout, and safer web sign-in.",
  },
  {
    version: "1.2.0",
    date: "2026-11-14",
    summary:
      "Family members on the mobile apps, and sale price for retired assets.",
  },
  {
    version: "1.1.0",
    date: "2026-11-12",
    summary:
      "One image for every install.",
  },
  {
    version: "1.0.1",
    date: "2026-11-11",
    summary:
      "An all-in-one image: PostgreSQL, the sync server and the web app in one container.",
  },
  {
    version: "1.0.0",
    date: "2026-11-04",
    summary:
      "First release: the self-hosted sync server and web app for Trend & Tend.",
  },
];

export function releaseNotesUrl(version: string): string {
  return `https://github.com/WrinkleByte/trend-tend-server/releases/tag/v${version}`;
}
