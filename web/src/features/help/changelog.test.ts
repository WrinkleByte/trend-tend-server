// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Help & About's "What's new" must start with this version: a version PR that
// forgets its changelog line fails here. Run with `npm test`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHANGELOG } from "./changelog.ts";

const pkg = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };

test("the newest changelog entry is this version", () => {
  assert.equal(CHANGELOG[0].version, pkg.version);
});

test("entries are newest first, dated, with a summary", () => {
  const key = (v: string) => v.split(".").map((n) => n.padStart(4, "0")).join(".");
  for (let i = 1; i < CHANGELOG.length; i++) {
    assert.ok(key(CHANGELOG[i - 1].version) > key(CHANGELOG[i].version), `${CHANGELOG[i - 1].version} before ${CHANGELOG[i].version}`);
  }
  for (const r of CHANGELOG) {
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.summary.length > 10, r.version);
  }
});
