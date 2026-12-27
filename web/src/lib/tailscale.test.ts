// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import { tagOwnersSnippet, tailscaleTags, trendTendPolicy } from "./tailscale.ts";

const parse = (snippet: string) => JSON.parse(`{${snippet.replace(/,\s*$/, "")}}`);

test("the full policy defines the tag and allows only the sync port", () => {
  assert.deepEqual(JSON.parse(trendTendPolicy("tag:trend-tend")), {
    tagOwners: { "tag:trend-tend": ["autogroup:admin"] },
    acls: [{ action: "accept", src: ["tag:trend-tend"], dst: ["tag:trend-tend:80"] }],
  });
});

test("the tagOwners snippet is valid inside a policy file's top-level object", () => {
  assert.deepEqual(parse(tagOwnersSnippet("tag:trend-tend")), {
    tagOwners: { "tag:trend-tend": ["autogroup:admin"] },
  });
});

test("several tags each get their own entry", () => {
  assert.deepEqual(tailscaleTags("tag:a, tag:b,"), ["tag:a", "tag:b"]);
  assert.deepEqual(parse(tagOwnersSnippet("tag:a,tag:b")), {
    tagOwners: { "tag:a": ["autogroup:admin"], "tag:b": ["autogroup:admin"] },
  });
  assert.deepEqual(JSON.parse(trendTendPolicy("tag:a,tag:b")).acls[0].dst, ["tag:a:80", "tag:b:80"]);
});
