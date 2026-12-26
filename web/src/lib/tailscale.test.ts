// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import { phoneTags, tagOwnersSnippet } from "./tailscale.ts";

const parse = (snippet: string) => JSON.parse(`{${snippet.replace(/,\s*$/, "")}}`);

test("the tagOwners snippet is valid inside a policy file's top-level object", () => {
  assert.deepEqual(parse(tagOwnersSnippet("tag:trend-tend-phone")), {
    tagOwners: { "tag:trend-tend-phone": ["autogroup:admin"] },
  });
});

test("several tags each get their own line", () => {
  assert.deepEqual(phoneTags("tag:a, tag:b,"), ["tag:a", "tag:b"]);
  assert.deepEqual(parse(tagOwnersSnippet("tag:a,tag:b")), {
    tagOwners: { "tag:a": ["autogroup:admin"], "tag:b": ["autogroup:admin"] },
  });
});
