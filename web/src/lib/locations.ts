// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Asset } from "../api/types";

/**
 * Where an asset is: a property, and properties nest (a shed at 22 Stagecoach Road).
 * The server's location_asset_id, falling back to the older fields that meant the same
 * thing for one kind of asset each (a property's parent, a valuable's linked property).
 */
export function locationOf(asset: Asset): string | null {
  return (
    asset.location_asset_id ??
    asset.property_details?.parent_asset_id ??
    asset.valuable_details?.linked_property_asset_id ??
    null
  );
}

export function isLocation(asset: Asset): boolean {
  // Home System counts too: households use it for the house itself, and the old
  // valuable "Located at" picker offered both.
  return asset.asset_type === "property" || asset.asset_type === "home_system";
}

/** A property, the properties inside it, and the other assets at it. */
export interface LocationNode {
  property: Asset;
  depth: number;
  children: LocationNode[];
  assets: Asset[];
}

export interface LocationTree {
  roots: LocationNode[];
  /** Assets at no property (or at one that no longer exists). */
  unplaced: Asset[];
}

const byName = (a: Asset, b: Asset) => a.name.localeCompare(b.name);

/** Every property arranged by where it is, with each asset under its property. A loop
 * (which the server refuses, but an old record could hold) is cut where it closes. */
export function buildLocationTree(assets: Asset[]): LocationTree {
  const properties = new Map(assets.filter(isLocation).map((p) => [p.id, p]));
  const childrenOf = new Map<string | null, Asset[]>();
  const assetsAt = new Map<string, Asset[]>();
  const unplaced: Asset[] = [];

  for (const asset of assets) {
    const at = locationOf(asset);
    const parent = at && properties.has(at) && at !== asset.id ? at : null;
    if (isLocation(asset)) {
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), asset]);
    } else if (parent) {
      assetsAt.set(parent, [...(assetsAt.get(parent) ?? []), asset]);
    } else {
      unplaced.push(asset);
    }
  }

  const placed = new Set<string>();
  const build = (property: Asset, depth: number): LocationNode => {
    placed.add(property.id);
    return {
      property,
      depth,
      children: (childrenOf.get(property.id) ?? [])
        .filter((child) => !placed.has(child.id))
        .sort(byName)
        .map((child) => build(child, depth + 1)),
      assets: (assetsAt.get(property.id) ?? []).sort(byName),
    };
  };
  const roots = (childrenOf.get(null) ?? []).sort(byName).map((p) => build(p, 0));
  // Properties only reachable through a loop: shown at the top rather than lost.
  for (const property of [...properties.values()].sort(byName)) {
    if (!placed.has(property.id)) roots.push(build(property, 0));
  }
  return { roots, unplaced: unplaced.sort(byName) };
}

/** Every node, parents before their children, for an indented list or picker. */
export function flatten(nodes: LocationNode[]): LocationNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

export function findNode(nodes: LocationNode[], propertyId: string): LocationNode | null {
  return flatten(nodes).find((node) => node.property.id === propertyId) ?? null;
}

/** How many assets are at this property, counting the properties inside it. */
export function countWithin(node: LocationNode): number {
  return node.assets.length + node.children.reduce((sum, child) => sum + 1 + countWithin(child), 0);
}

/** The properties this asset could be at: every property except itself and, for a
 * property, the ones inside it (that would be a loop). */
export function locationChoices(tree: LocationTree, asset?: Pick<Asset, "id" | "asset_type">): LocationNode[] {
  if (!asset) return flatten(tree.roots);
  const own = isLocation(asset as Asset) ? findNode(tree.roots, asset.id) : null;
  const excluded = new Set(own ? flatten([own]).map((n) => n.property.id) : [asset.id]);
  return flatten(tree.roots).filter((node) => !excluded.has(node.property.id));
}

/** "22 Stagecoach Road › Shed": the way down to a property. */
export function locationPath(assets: Asset[], propertyId: string): string {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const names: string[] = [];
  const seen = new Set<string>();
  let current: string | null = propertyId;
  while (current && byId.has(current) && !seen.has(current)) {
    seen.add(current);
    const asset: Asset = byId.get(current)!;
    names.unshift(asset.name);
    current = locationOf(asset);
  }
  return names.join(" › ");
}

/** The assets that can be put at [locationId]: everything but the location itself and
 * the properties it is inside (that would be a loop). */
export function assignableTo(assets: Asset[], locationId: string): Asset[] {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const excluded = new Set<string>([locationId]);
  let current = locationOf(byId.get(locationId) ?? ({} as Asset));
  while (current && !excluded.has(current)) {
    excluded.add(current);
    const next = byId.get(current);
    current = next ? locationOf(next) : null;
  }
  return assets.filter((a) => !excluded.has(a.id)).sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether [asset] matches a search: every word of [query] found in its name or its
 * type, either way of writing the type ("home_system" or "home system") or as the
 * app's language names it ([typeLabel], e.g. "Fahrzeug"). */
export function matchesAssetSearch(
  asset: Pick<Asset, "name" | "asset_type">,
  query: string,
  typeLabel = "",
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${asset.name} ${asset.asset_type} ${asset.asset_type.replace(/_/g, " ")} ${typeLabel}`.toLowerCase();
  return words.every((w) => text.includes(w));
}
