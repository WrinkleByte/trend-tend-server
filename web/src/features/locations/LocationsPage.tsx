// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { listAssets } from "../../api/assets";
import { t } from "../../i18n/index.ts";
import { buildLocationTree, findNode, flatten, locationPath } from "../../lib/locations";
import { LocationBranch, LocationContents } from "./LocationContents";

/** Where everything is: every property, the ones inside it indented, and the assets at
 * each. "Show" narrows it to one property and everything inside it (?at=<id>). */
export function LocationsPage() {
  const { data: assets, isLoading } = useQuery({ queryKey: ["assets"], queryFn: () => listAssets() });
  const [searchParams, setSearchParams] = useSearchParams();
  const at = searchParams.get("at");

  if (isLoading || !assets) return <p>{t("Loading…")}</p>;
  const active = assets.filter((a) => a.status === "active");
  const tree = buildLocationTree(active);
  const scope = at ? findNode(tree.roots, at) : null;

  return (
    <div className="locations-page">
      <h1>{t("Locations")}</h1>
      <p className="field-hint">
        {t("Properties are locations: a house, a shed, a garage. Set where anything is on its Details tab, including a property inside another.")}
      </p>

      {tree.roots.length === 0 ? (
        <p>
          {t("No properties yet. Add one on the Assets page (type Property), then set where your things are.")}{" "}
          <Link to="/inventory?category=property">{t("Assets")}</Link>
        </p>
      ) : (
        <>
          <label className="locations-scope">
            {t("Show")}{" "}
            <select value={scope ? at! : ""} onChange={(e) => setSearchParams(e.target.value ? { at: e.target.value } : {})}>
              <option value="">{t("Whole household")}</option>
              {flatten(tree.roots).map((node) => (
                <option key={node.property.id} value={node.property.id}>
                  {" ".repeat(node.depth) + (node.depth > 0 ? "↳ " : "") + node.property.name}
                </option>
              ))}
            </select>
          </label>

          {scope ? (
            <>
              <h2>
                <Link to={`/assets/${scope.property.id}`}>{locationPath(active, scope.property.id)}</Link>
              </h2>
              <LocationContents assets={scope.assets} inside={scope.children} />
            </>
          ) : (
            <>
              {tree.roots.map((node) => (
                <LocationBranch key={node.property.id} node={node} />
              ))}
              {tree.unplaced.length > 0 && (
                <section className="location-branch">
                  <h3 className="location-heading">{t("Not at a property")}</h3>
                  <LocationContents assets={tree.unplaced} inside={[]} />
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
