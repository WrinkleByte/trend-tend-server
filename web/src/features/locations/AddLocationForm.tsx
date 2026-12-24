// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { createAsset } from "../../api/assets";
import type { Asset, AssetType } from "../../api/types";
import { t } from "../../i18n/index.ts";
import { LocationSelect } from "./LocationSelect";

/** Adds a location (a Property or Home System), optionally inside another one. */
export function AddLocationForm({
  assets,
  inside,
  here,
  onAdded,
}: {
  assets: Asset[];
  inside?: string | null;
  /** Adding right inside one location ("Add location here"): no picker for where. */
  here?: boolean;
  onAdded?: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [type, setType] = useState<AssetType>("property");
  const [parent, setParent] = useState<string | null>(inside ?? null);
  const create = useMutation({
    mutationFn: () =>
      createAsset({ asset_type: type, name: name.trim(), ...(parent ? { location_asset_id: parent } : {}) }),
    onSuccess: () => {
      setName("");
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      onAdded?.();
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) create.mutate();
  }
  return (
    <form className="inline-form location-add" onSubmit={submit} aria-label={t("Add location")}>
      <input
        placeholder={t("New location (e.g. Garage)")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus={here}
      />
      <select value={type} onChange={(e) => setType(e.target.value as AssetType)} aria-label={t("Type")}>
        <option value="property">{t("Property")}</option>
        <option value="home_system">{t("Home System")}</option>
      </select>
      {!here && assets.some((a) => a.asset_type === "property" || a.asset_type === "home_system") && (
        <LocationSelect assets={assets} value={parent} onChange={setParent} />
      )}
      <button type="submit" disabled={create.isPending || !name.trim()}>
        {t("Add location")}
      </button>
    </form>
  );
}
