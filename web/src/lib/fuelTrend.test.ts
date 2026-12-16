// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// The apps' FuelEconomyTrendTest, case for case (Vikunja #210), so the web's
// trend and post-save dialog show the numbers the apps do.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FuelLogLike } from "./costs.ts";
import { afterSave, fuelTrends, signedChange } from "./fuelTrend.ts";

const near = (actual: number | undefined, expected: number) =>
  assert.ok(actual != null && Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`);

const log = (id: string, day: number, odometer: number | null, gallons: number | null, full = true): FuelLogLike => ({
  id,
  performed_at: `2026-03-${String(day).padStart(2, "0")}T12:00:00Z`,
  odometer_reading: odometer,
  gallons,
  is_fill_up: full,
});

// The same fixture as the apps' trendFixture: readings of 30, 25, 30, 30.3 and 36 mpg.
const fixture = [
  log("f0", 1, 10_000, 10),
  log("f1", 5, 10_300, 10),
  log("f2", 9, 10_550, 10),
  log("f3", 13, 10_850, 10),
  log("f4", 17, 11_153, 10),
  log("f5", 21, 11_513, 10),
];

test("the first reading has nothing to compare with", () => {
  const f1 = fuelTrends(fixture, "imperial").get("f1")!;
  near(f1.economy, 30);
  assert.equal(f1.vsPrevious, null);
  assert.equal(f1.vsRecentAverage, null);
});

test("worse, better and same against the previous fill-up", () => {
  const all = fuelTrends(fixture, "imperial");
  assert.equal(all.get("f2")!.vsPrevious!.trend, "worse");
  near(all.get("f2")!.vsPrevious!.change, -5);
  near(all.get("f2")!.vsPrevious!.baseline, 30);
  assert.equal(all.get("f3")!.vsPrevious!.trend, "better");
  near(all.get("f3")!.vsPrevious!.change, 5);
  assert.equal(all.get("f4")!.vsPrevious!.trend, "same");
  near(all.get("f4")!.vsPrevious!.change, 0.3);
});

test("the recent average needs two earlier readings and covers up to five", () => {
  const all = fuelTrends(fixture, "imperial");
  assert.equal(all.get("f2")!.vsRecentAverage, null);
  assert.equal(all.get("f3")!.recentAverageCount, 2);
  near(all.get("f3")!.vsRecentAverage!.baseline, 27.5);
  assert.equal(all.get("f5")!.recentAverageCount, 4);
  near(all.get("f5")!.vsRecentAverage!.baseline, (30 + 25 + 30 + 30.3) / 4);
  const eight = Array.from({ length: 8 }, (_, i) => log(`x${i}`, i + 1, 10_000 + i * 300, 10));
  assert.equal(fuelTrends(eight, "imperial").get("x7")!.recentAverageCount, 5);
});

test("km/L works the change out in its own unit", () => {
  const f3 = fuelTrends(fixture, "metric").get("f3")!.vsPrevious!;
  assert.equal(f3.trend, "better");
  near(f3.change, ((30 - 25) * 1.609344) / 3.785411784);
});

test("a partial fill-up folds into the next full one", () => {
  const logs = [log("a", 1, 10_000, 10), log("p", 3, 10_150, 4, false), log("b", 5, 10_300, 6)];
  assert.equal(fuelTrends(logs, "imperial").get("p"), undefined);
  near(fuelTrends(logs, "imperial").get("b")!.economy, 30);
  assert.equal(afterSave(logs, "p", "imperial")!.kind, "partial");
});

test("after saving: first full, a reading, no reading, unknown", () => {
  assert.equal(afterSave([log("a", 1, 10_000, 10)], "a", "imperial")!.kind, "first_full");
  const saved = afterSave(fixture, "f5", "imperial")!;
  assert.equal(saved.kind, "reading");
  near(saved.feedback!.economy, 36);
  const noVolume = [log("a", 1, 10_000, 10), log("b", 5, 10_300, null), log("c", 9, 10_600, 10)];
  assert.equal(afterSave(noVolume, "b", "imperial")!.kind, "no_reading");
  assert.equal(afterSave(noVolume, "c", "imperial")!.kind, "reading");
  assert.equal(afterSave([log("a", 1, 10_000, 10), log("b", 5, null, 10)], "b", "imperial")!.kind, "no_reading");
  assert.equal(afterSave(fixture, "nope", "imperial"), null);
});

test("a fill-up entered out of order is compared by date", () => {
  const logs = [...fixture.slice(0, 3), log("late", 3, 10_150, 5)];
  const all = fuelTrends(logs, "imperial");
  assert.equal(all.get("late")!.vsPrevious, null);
  near(all.get("f1")!.economy, 15);
  assert.equal(all.get("f1")!.vsPrevious!.trend, "worse");
});

test("changes carry their sign, with a true minus", () => {
  assert.equal(signedChange(1.84, "en-US"), "+1.8");
  assert.equal(signedChange(-2.4, "en-US"), "−2.4");
  assert.equal(signedChange(0.01, "en-US"), "0.0");
  assert.equal(signedChange(-2.4, "de-DE"), "−2,4");
});

// The scorecard (#210): the same cases as the apps' FuelEconomyTrendTest.
const priced: FuelLogLike[] = [
  { ...log("p0", 1, 10_000, 10), cost_per_gallon: "3.00", total_cost: "30.00" },
  { ...log("p1", 5, 10_250, 10), cost_per_gallon: "3.10", total_cost: "31.00" }, // 25 mpg
  { ...log("p2", 9, 10_530, 10), cost_per_gallon: "3.00", total_cost: "30.00" }, // 28 mpg
  { ...log("p3", 13, 10_850, 10), cost_per_gallon: "2.90", total_cost: "29.00" }, // 32 mpg: best of 3
];

test("the scorecard has distance, cost per mile and the price change", () => {
  const card = afterSave(priced, "p3", "imperial")!.scorecard!;
  near(card.distance, 320);
  near(card.costPerDistance!, 29 / 320);
  near(card.priceChange!, -0.1);
});

test("a personal best needs three readings and counts the streak", () => {
  const best = afterSave(priced, "p3", "imperial")!.scorecard!;
  assert.equal(best.celebration, "personal_best");
  assert.equal(best.streak, 2);
  const two = afterSave(priced.slice(0, 3), "p2", "imperial")!.scorecard!;
  assert.equal(two.celebration, "improved");
  assert.equal(two.streak, 1);
});

test("each reading is greeted by how it compares", () => {
  const greet = (id: string) => afterSave(fixture, id, "imperial")!.scorecard!.celebration;
  assert.deepEqual(["f1", "f2", "f3", "f4", "f5"].map(greet), ["none", "worse", "improved", "same", "personal_best"]);
});

test("metric shows kilometres and price per litre", () => {
  const card = afterSave(priced, "p3", "metric")!.scorecard!;
  near(card.distance, 320 * 1.609344);
  near(card.priceChange!, -0.1 / 3.785411784);
});

test("a missing cost or price is left out", () => {
  const logs: FuelLogLike[] = [log("a", 1, 10_000, 10), { ...log("b", 5, 10_300, 10), cost_per_gallon: "3.00" }];
  const card = afterSave(logs, "b", "imperial")!.scorecard!;
  assert.equal(card.costPerDistance, null);
  assert.equal(card.priceChange, null);
});
