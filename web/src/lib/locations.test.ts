// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asset } from "../api/types.ts";
import { assignableTo, matchesAssetSearch, buildLocationTree, countWithin, findNode, flatten, locationChoices, locationOf, locationPath } from "./locations.ts";

function asset(id: string, asset_type: Asset["asset_type"], location: string | null = null, extra: Partial<Asset> = {}): Asset {
  return {
    id,
    name: id,
    asset_type,
    location_asset_id: location,
    property_details: null,
    valuable_details: null,
    ...extra,
  } as Asset;
}

const household = [
  asset("House", "property"),
  asset("Shed", "property", "House"),
  asset("Shelf", "property", "Shed"),
  asset("Cabin", "property"),
  asset("Golf", "vehicle", "House"),
  asset("Mower", "equipment", "Shed"),
  asset("Drill", "equipment", "Shelf"),
  asset("Canoe", "equipment", "Cabin"),
  asset("Ring", "valuable"),
];

test("properties nest, and each asset sits under its property", () => {
  const tree = buildLocationTree(household);
  assert.deepEqual(
    flatten(tree.roots).map((n) => `${"  ".repeat(n.depth)}${n.property.name}: ${n.assets.map((a) => a.name).join(",")}`),
    ["Cabin: Canoe", "House: Golf", "  Shed: Mower", "    Shelf: Drill"],
  );
  assert.deepEqual(tree.unplaced.map((a) => a.name), ["Ring"]);
});

test("a property's count includes everything inside it", () => {
  const tree = buildLocationTree(household);
  // House: Golf + Shed (+ Mower) + Shelf (+ Drill)
  assert.equal(countWithin(findNode(tree.roots, "House")!), 5);
  assert.equal(countWithin(findNode(tree.roots, "Shed")!), 3);
});

test("a property can't be put inside itself or anything inside it", () => {
  const tree = buildLocationTree(household);
  assert.deepEqual(locationChoices(tree, { id: "Shed", asset_type: "property" }).map((n) => n.property.name), ["Cabin", "House"]);
  assert.deepEqual(locationChoices(tree, { id: "Golf", asset_type: "vehicle" }).length, 4);
});

test("older records: a property's parent or a valuable's linked property is its location", () => {
  const shed = asset("Shed", "property", null, { property_details: { address: null, parent_asset_id: "House", install_date: null } });
  const ring = asset("Ring", "valuable", null, {
    valuable_details: {
      manufacturer: null,
      model_number: null,
      serial_number: null,
      warranty_expiration: null,
      purchase_location: null,
      linked_property_asset_id: "Shed",
    },
  });
  assert.equal(locationOf(shed), "House");
  assert.equal(locationOf(ring), "Shed");
  assert.equal(locationPath([asset("House", "property"), shed, ring], "Shed"), "House › Shed");
});

test("a loop or a missing property loses nothing", () => {
  const tree = buildLocationTree([asset("A", "property", "B"), asset("B", "property", "A"), asset("Bike", "vehicle", "Gone")]);
  assert.deepEqual(flatten(tree.roots).map((n) => n.property.name).sort(), ["A", "B"]);
  assert.deepEqual(tree.unplaced.map((a) => a.name), ["Bike"]);
});

test("a home system is a location too", () => {
  const tree = buildLocationTree([asset("Stage Coach", "home_system"), asset("TV", "valuable", "Stage Coach")]);
  assert.deepEqual(flatten(tree.roots).map((n) => `${n.property.name}: ${n.assets.map((a) => a.name)}`), ["Stage Coach: TV"]);
});

test("assigning to a property leaves out itself and the properties it is inside", () => {
  const names = assignableTo(household, "Shed").map((a) => a.name);
  assert.ok(!names.includes("Shed") && !names.includes("House"));
  assert.ok(names.includes("Back shelf") || names.includes("Shelf"));
  assert.ok(names.includes("Golf") && names.includes("Ring") && names.includes("Cabin"));
});

test("asset search matches every word against the name or the type", () => {
  const mower = { name: "Push Mower", asset_type: "equipment" } as const;
  assert.ok(matchesAssetSearch(mower, "mow"));
  assert.ok(matchesAssetSearch(mower, "push equip"));
  assert.ok(!matchesAssetSearch(mower, "golf"));
  assert.ok(matchesAssetSearch({ name: "Stage Coach", asset_type: "home_system" }, "home system"));
  assert.ok(matchesAssetSearch(mower, "  "));
  assert.ok(matchesAssetSearch(mower, "gerät", "Gerät"));
});
