// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { updateAsset } from "../../api/assets";
import type { Asset } from "../../api/types";
import { plural, t } from "../../i18n/index.ts";
import { assignableTo, locationOf, locationPath, matchesAssetSearch } from "../../lib/locations";
import { assetTypeLabel } from "../assets/assetTypes";

/** Picks which assets are at a location. Those here now are listed first and start
 * ticked; ticking moves one here (from wherever it is, shown under its name),
 * unticking takes it out. A search narrows a long list. */
export function AssignAssets({ assets, locationId }: { assets: Asset[]; locationId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const active = assets.filter((a) => a.status === "active");
  const choices = assignableTo(active, locationId);
  const here = new Set(choices.filter((a) => locationOf(a) === locationId).map((a) => a.id));
  const [picked, setPicked] = useState<Set<string>>(here);
  const changes = choices.filter((a) => here.has(a.id) !== picked.has(a.id));
  const shown = choices.filter((a) => matchesAssetSearch(a, query, assetTypeLabel(a.asset_type)));
  const hereNow = shown.filter((a) => here.has(a.id));
  const elsewhere = shown.filter((a) => !here.has(a.id));
  const save = useMutation({
    mutationFn: async () => {
      for (const asset of changes) {
        await updateAsset(asset.id, { location_asset_id: picked.has(asset.id) ? locationId : null });
      }
    },
    onSuccess: () => {
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
  });
  if (!open) {
    return (
      <button
        type="button"
        className="secondary"
        onClick={() => {
          setPicked(new Set(here));
          setQuery("");
          setOpen(true);
        }}
      >
        {t("Assign assets")}
      </button>
    );
  }
  const row = (asset: Asset) => {
    const at = locationOf(asset);
    return (
      <li key={asset.id}>
        <label className="check-label">
          <input
            type="checkbox"
            checked={picked.has(asset.id)}
            onChange={(e) => {
              const next = new Set(picked);
              if (e.target.checked) next.add(asset.id);
              else next.delete(asset.id);
              setPicked(next);
            }}
          />
          <span className="location-assign-name">
            <span>
              <strong>{asset.name}</strong> <span className="asset-type">{assetTypeLabel(asset.asset_type)}</span>
            </span>
            {at !== locationId && (
              <span className="location-assign-where">
                {at ? t("At {place}", { place: locationPath(active, at) }) : t("Not at a location")}
              </span>
            )}
          </span>
        </label>
      </li>
    );
  };
  return (
    <div className="location-assign">
      <input
        type="search"
        className="location-assign-search"
        placeholder={t("Search assets")}
        aria-label={t("Search assets")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoFocus
      />
      <div className="location-assign-list">
        {hereNow.length > 0 && (
          <>
            <h4>{t("Here now")}</h4>
            <ul>{hereNow.map(row)}</ul>
          </>
        )}
        {elsewhere.length > 0 && (
          <>
            <h4>{t("Everything else")}</h4>
            <ul>{elsewhere.map(row)}</ul>
          </>
        )}
        {shown.length === 0 && <p className="location-empty">{t("No assets match.")}</p>}
      </div>
      {save.isError && <p className="error">{t("Couldn't save. Please try again.")}</p>}
      <div className="location-assign-actions">
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending || changes.length === 0}>
          {changes.length === 0 ? t("Save") : plural(changes.length, "Save, {n} change", "Save, {n} changes")}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)} disabled={save.isPending}>
          {t("Cancel")}
        </button>
      </div>
    </div>
  );
}
