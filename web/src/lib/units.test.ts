// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultEconomyUnit,
  distanceLabel,
  distanceToMiles,
  distanceToMilesExact,
  economyInUnit,
  economyLabelFor,
  economyToMpg,
  economyUnit,
  effectiveUnitSystem,
  higherIsBetter,
  preferredEconomyUnit,
  pricePerVolumeForDisplay,
  pricePerVolumeToPerGallon,
  readingForDisplay,
  storedUnlessUnchanged,
  usageForDisplay,
  usageLabel,
  usageToStored,
  volumeForDisplay,
  volumeLabel,
  volumeToGallons,
} from "./units.ts";

const near = (actual: number, expected: number, tolerance = 0.005) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test("the UK is its own unit system, as on the phones", () => {
  assert.equal(effectiveUnitSystem(null, "uk"), "uk");
  assert.equal(effectiveUnitSystem("uk", "metric"), "uk");
  assert.equal(effectiveUnitSystem(null, "nonsense"), "imperial");
  assert.equal(effectiveUnitSystem(undefined, undefined), "imperial");
});

test("each system's distance, volume and default economy unit", () => {
  assert.deepEqual(
    (["imperial", "metric", "uk"] as const).map((s) => [distanceLabel(s), volumeLabel(s), defaultEconomyUnit(s)]),
    [
      ["mi", "gal", "us_mpg"],
      ["km", "L", "km_per_l"],
      ["mi", "L", "uk_mpg"],
    ],
  );
});

test("economy in every unit matches the phones' UnitFormatter", () => {
  near(economyInUnit(29.6, "us_mpg"), 29.6);
  near(economyInUnit(29.6, "km_per_l"), 12.584);
  near(economyInUnit(29.6, "l_per_100km"), 7.946);
  near(economyInUnit(29.6, "uk_mpg"), 35.548);
  assert.equal(economyInUnit(0, "l_per_100km"), 0);
  for (const unit of ["us_mpg", "uk_mpg", "km_per_l", "l_per_100km"] as const) {
    near(economyToMpg(economyInUnit(29.6, unit), unit), 29.6, 1e-9);
  }
  assert.equal(economyLabelFor("l_per_100km"), "L/100 km");
});

test("without a browser choice, the unit system decides", () => {
  assert.equal(preferredEconomyUnit(), null);
  assert.equal(economyUnit("metric"), "km_per_l");
  assert.equal(economyUnit("metric", "l_per_100km"), "l_per_100km");
  assert.equal(higherIsBetter("imperial"), true);
});

test("readings: kilometres only in metric, stored as whole miles", () => {
  assert.equal(readingForDisplay(41850, "metric"), 67351);
  assert.equal(distanceToMiles(67351, "metric"), 41850);
  assert.equal(readingForDisplay(41850, "uk"), 41850);
  assert.equal(distanceToMiles(41850, "imperial"), 41850);
  near(distanceToMilesExact(16.1, "metric"), 10.004, 0.001);
});

test("volume and price: litres in metric and the UK", () => {
  near(volumeForDisplay(12.4, "metric"), 46.939);
  near(volumeToGallons(46.939, "uk"), 12.4);
  assert.equal(volumeToGallons(12.4, "imperial"), 12.4);
  near(pricePerVolumeForDisplay(3.785, "uk"), 1.0, 0.001);
  near(pricePerVolumeToPerGallon(1, "metric"), 3.785, 0.001);
});

test("usage: hours for equipment, distance for the rest", () => {
  assert.equal(usageLabel("equipment", "metric"), "hrs");
  assert.equal(usageLabel("vehicle", "metric"), "km");
  assert.equal(usageForDisplay(120, "equipment", "metric"), 120);
  assert.equal(usageForDisplay(3000, "vehicle", "metric"), 4828);
  assert.equal(usageToStored(5000, "vehicle", "metric"), 3107);
  assert.equal(usageToStored(120.4, "equipment", "metric"), 120);
});

test("an untouched converted field saves its stored value exactly", () => {
  const toMiles = (v: number) => distanceToMiles(v, "metric");
  assert.equal(storedUnlessUnchanged("67351", "67351", 41850, toMiles), 41850);
  assert.equal(storedUnlessUnchanged("67400", "67351", 41850, toMiles), 41880);
  assert.equal(storedUnlessUnchanged("", "67351", 41850, toMiles), null);
  assert.equal(storedUnlessUnchanged("12.4", "12.4", "12.400", (v) => String(v)), "12.400");
});
