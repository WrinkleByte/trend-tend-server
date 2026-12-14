// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// formatMoney follows the household's currency (#203). Run with `npm test`
// (Node's built-in runner, Node 22.18+).

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { formatMoney, setMoneyCurrency } from "./format.ts";

afterEach(() => {
  setMoneyCurrency(undefined);
});

test("no household currency falls back to USD", () => {
  setMoneyCurrency(undefined);
  const money = formatMoney(12.5);
  assert.ok(money.includes("12.50"), money);
  assert.ok(!money.includes("€"), money);
});

test("a household currency is used for display", () => {
  setMoneyCurrency("eur");
  assert.ok(formatMoney(12.5).includes("€"));
});

test("non-ISO codes fall back to USD", () => {
  setMoneyCurrency("EURO");
  assert.ok(!formatMoney(12.5).includes("€"));
  setMoneyCurrency("€");
  assert.ok(!formatMoney(12.5).includes("€"));
});