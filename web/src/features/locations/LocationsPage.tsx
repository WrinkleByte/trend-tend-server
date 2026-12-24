// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { listAssets } from "../../api/assets";
import type { Asset } from "../../api/types";
import { plural, t } from "../../i18n/index.ts";
import { buildLocationTree, countWithin, locationOf, type LocationNode } from "../../lib/locations";
import { assetTypeLabel } from "../assets/assetTypes";
import { useWebFeature } from "../../app/webFeatures";
import { AddLocationForm } from "./AddLocationForm";
import { AssignAssets } from "./AssignAssets";

/** The locations ?at=<id> opens (from a property's page): it and every location it is
 * inside, so it shows in place in the tree. */
function openedBy(assets: Asset[], at: string | null): Set<string> {
  const open = new Set<string>();
  const byId = new Map(assets.map((a) => [a.id, a]));
  let current = at;
  while (current && byId.has(current) && !open.has(current)) {
    open.add(current);
    current = locationOf(byId.get(current)!);
  }
  return open;
}

function AssetRows({ assets }: { assets: Asset[] }) {
  if (assets.length === 0) return null;
  return (
    <ul className="asset-list">
      {assets.map((asset) => (
        <li key={asset.id}>
          <Link to={`/assets/${asset.id}`}>
            <strong>{asset.name}</strong>
            <span className="asset-type">{assetTypeLabel(asset.asset_type)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Toggle({ open, name, onClick }: { open: boolean; name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="location-toggle"
      aria-expanded={open}
      aria-label={open ? t("Collapse {name}", { name }) : t("Expand {name}", { name })}
      onClick={onClick}
    >
      {open ? "▾" : "▸"}
    </button>
  );
}

/** One location: a row that opens and closes. Open, it shows the locations inside it
 * (each closed until opened, indented), the assets at it, and Assign assets. */
function LocationRow({
  node,
  assets,
  open,
  toggle,
}: {
  node: LocationNode;
  assets: Asset[];
  open: Set<string>;
  toggle: (id: string) => void;
}) {
  const isOpen = open.has(node.property.id);
  const count = countWithin(node);
  const [adding, setAdding] = useState(false);
  return (
    <section className="location-branch">
      <h3 className="location-heading">
        <Toggle open={isOpen} name={node.property.name} onClick={() => toggle(node.property.id)} />
        <Link to={`/assets/${node.property.id}`}>{node.property.name}</Link>
        {count > 0 && <span className="location-count">{plural(count, "{n} item", "{n} items")}</span>}
      </h3>
      {isOpen && (
        <div className="location-contents">
          {node.children.map((child) => (
            <LocationRow key={child.property.id} node={child} assets={assets} open={open} toggle={toggle} />
          ))}
          <AssetRows assets={node.assets} />
          {node.children.length === 0 && node.assets.length === 0 && (
            <p className="location-empty">{t("Nothing here yet.")}</p>
          )}
          <div className="location-actions">
            <AssignAssets assets={assets} locationId={node.property.id} key={node.property.id} />
            {!adding && (
              <button type="button" className="secondary" onClick={() => setAdding(true)}>
                {t("Add location here")}
              </button>
            )}
          </div>
          {adding && (
            <AddLocationForm
              assets={assets.filter((a) => a.status === "active")}
              inside={node.property.id}
              here
              onAdded={() => setAdding(false)}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** Where everything is: the top-level locations, each opening to the locations inside
 * it and the assets at it. All closed to start; ?at=<id> opens the way to one. */
export function LocationsPage() {
  const { data: assets, isLoading } = useQuery({ queryKey: ["assets"], queryFn: () => listAssets() });
  const [searchParams] = useSearchParams();
  const [open, setOpen] = useState<Set<string> | null>(null);
  const [unplacedOpen, setUnplacedOpen] = useState(false);
  const enabled = useWebFeature("locations");

  if (!enabled) {
    return (
      <div className="locations-page">
        <h1>{t("Locations")}</h1>
        <p>{t("Locations isn't turned on for this server. Its administrator can turn it on with WEB_LOCATIONS=true.")}</p>
      </div>
    );
  }
  if (isLoading || !assets) return <p>{t("Loading…")}</p>;
  const active = assets.filter((a) => a.status === "active");
  const tree = buildLocationTree(active);
  const opened = open ?? openedBy(active, searchParams.get("at"));
  const toggle = (id: string) => {
    const next = new Set(opened);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };
  const notAt = t("Not at a property");

  return (
    <div className="locations-page">
      <h1>{t("Locations")}</h1>
      <p className="field-hint">
        {t("A location is a property or home system: a house, a shed, a garage. Open one to see the locations inside it and what's there.")}
      </p>
      <AddLocationForm assets={active} />

      {tree.roots.length === 0 ? (
        <p>{t("No locations yet. Add one above, then assign assets to it.")}</p>
      ) : (
        <>
          {tree.roots.map((node) => (
            <LocationRow key={node.property.id} node={node} assets={assets} open={opened} toggle={toggle} />
          ))}
          {tree.unplaced.length > 0 && (
            <section className="location-branch">
              <h3 className="location-heading">
                <Toggle open={unplacedOpen} name={notAt} onClick={() => setUnplacedOpen(!unplacedOpen)} />
                {notAt}
                <span className="location-count">{plural(tree.unplaced.length, "{n} item", "{n} items")}</span>
              </h3>
              {unplacedOpen && (
                <div className="location-contents">
                  <AssetRows assets={tree.unplaced} />
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
