// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Asset } from "../../api/types";
import { t } from "../../i18n/index.ts";
import { buildLocationTree, locationChoices } from "../../lib/locations";

/** Picks the property an asset is at, from every property indented under the one it's
 * at. A property can't be put inside itself or anything inside it. */
export function LocationSelect({
  assets,
  asset,
  value,
  onChange,
  id,
}: {
  assets: Asset[];
  asset?: Pick<Asset, "id" | "asset_type">;
  value: string | null;
  onChange: (locationId: string | null) => void;
  id?: string;
}) {
  const active = assets.filter((a) => a.status === "active" || a.id === value);
  const choices = locationChoices(buildLocationTree(active), asset);
  return (
    <select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} aria-label={t("Location")}>
      <option value="">{t("Not at a property")}</option>
      {choices.map((node) => (
        <option key={node.property.id} value={node.property.id}>
          {" ".repeat(node.depth) + (node.depth > 0 ? "↳ " : "") + node.property.name}
        </option>
      ))}
    </select>
  );
}
