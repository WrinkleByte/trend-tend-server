// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from "react-router-dom";
import type { Asset } from "../../api/types";
import { plural, t } from "../../i18n/index.ts";
import { countWithin, type LocationNode } from "../../lib/locations";
import { assetTypeLabel } from "../assets/assetTypes";

function AssetRow({ asset }: { asset: Asset }) {
  return (
    <li>
      <Link to={`/assets/${asset.id}`}>
        <strong>{asset.name}</strong>
        <span className="asset-type">{assetTypeLabel(asset.asset_type)}</span>
      </Link>
    </li>
  );
}

/** What's at a property: its own assets, then each property inside it, indented, with
 * what's at that one. */
export function LocationContents({ assets, inside }: { assets: Asset[]; inside: LocationNode[] }) {
  if (assets.length === 0 && inside.length === 0) {
    return <p className="location-empty">{t("Nothing here yet.")}</p>;
  }
  return (
    <div className="location-contents">
      {assets.length > 0 && (
        <ul className="asset-list">
          {assets.map((asset) => (
            <AssetRow key={asset.id} asset={asset} />
          ))}
        </ul>
      )}
      {inside.map((child) => (
        <LocationBranch key={child.property.id} node={child} />
      ))}
    </div>
  );
}

/** A property as a heading, with everything at it indented beneath. */
export function LocationBranch({ node }: { node: LocationNode }) {
  const count = countWithin(node);
  return (
    <section className="location-branch">
      <h3 className="location-heading">
        <Link to={`/assets/${node.property.id}`}>{node.property.name}</Link>
        {count > 0 && <span className="location-count">{plural(count, "{n} item", "{n} items")}</span>}
      </h3>
      <LocationContents assets={node.assets} inside={node.children} />
    </section>
  );
}
