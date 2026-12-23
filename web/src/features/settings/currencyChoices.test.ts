// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import { currencyChoices } from "./currencyChoices.ts";

test("common currencies first, named like the phones' picker", () => {
  const list = currencyChoices("", "en");
  assert.deepEqual(list.slice(0, 3).map((c) => c.code), ["USD", "EUR", "GBP"]);
  assert.equal(list[1].label, "Euro (EUR)");
  assert.ok(list.length > 100, "every other currency the browser knows");
  assert.equal(new Set(list.map((c) => c.code)).size, list.length, "each once");
});

test("a saved currency is always offered, even an unusual one", () => {
  assert.ok(currencyChoices("XAU", "en").some((c) => c.code === "XAU"));
});
