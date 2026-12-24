// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { updateAsset } from "../../api/assets";
import type { Asset } from "../../api/types";
import { t } from "../../i18n/index.ts";
import { assignableTo, locationOf } from "../../lib/locations";
import { assetTypeLabel } from "../assets/assetTypes";

/** Picks which assets are at a location: those already there are ticked; ticking moves
 * one here, unticking takes it out (to no location). */
export function AssignAssets({ assets, locationId }: { assets: Asset[]; locationId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const choices = assignableTo(
    assets.filter((a) => a.status === "active"),
    locationId,
  );
  const here = new Set(choices.filter((a) => locationOf(a) === locationId).map((a) => a.id));
  const [picked, setPicked] = useState<Set<string>>(here);
  const save = useMutation({
    mutationFn: async () => {
      for (const asset of choices) {
        const now = here.has(asset.id);
        const want = picked.has(asset.id);
        if (now !== want) await updateAsset(asset.id, { location_asset_id: want ? locationId : null });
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
          setOpen(true);
        }}
      >
        {t("Assign assets")}
      </button>
    );
  }
  return (
    <div className="location-assign">
      <ul className="location-assign-list">
        {choices.map((asset) => (
          <li key={asset.id}>
            <label>
              <input
                type="checkbox"
                checked={picked.has(asset.id)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(asset.id);
                  else next.delete(asset.id);
                  setPicked(next);
                }}
              />{" "}
              {asset.name} <span className="asset-type">{assetTypeLabel(asset.asset_type)}</span>
            </label>
          </li>
        ))}
      </ul>
      {save.isError && <p className="error">{t("Couldn't save. Please try again.")}</p>}
      <div className="location-assign-actions">
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending}>
          {t("Save")}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)} disabled={save.isPending}>
          {t("Cancel")}
        </button>
      </div>
    </div>
  );
}
