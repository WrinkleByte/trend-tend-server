// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentHousehold, updateHouseholdSettings } from "../../api/households";
import {
  ECONOMY_UNITS,
  economyMenuLabel,
  effectiveUnitSystem,
  preferredEconomyUnit,
  setPreferredEconomyUnit,
  subscribeEconomyUnit,
  type EconomyUnit,
  type UnitSystem,
} from "../../lib/units";
import { currencyChoices } from "./currencyChoices";

const UNIT_SYSTEMS: { value: UnitSystem; label: string }[] = [
  { value: "imperial", label: "Imperial (mi, gal, mpg)" },
  { value: "metric", label: "Metric (km, L, km/L)" },
  { value: "uk", label: "UK (mi, L, UK mpg)" },
];

/**
 * Regional settings: the household's units and currency (owners change them,
 * the same settings as the phones' Household Defaults), and how this browser
 * shows fuel economy (like each phone's own Fuel Economy setting).
 */
export function RegionalSection() {
  const queryClient = useQueryClient();
  const { data: household } = useQuery({ queryKey: ["household"], queryFn: getCurrentHousehold });
  const isOwner = household?.my_role === "owner";
  const units = effectiveUnitSystem(null, household?.settings?.unit_system);
  const currency = (household?.settings?.currency as string | undefined) ?? "";
  const economy = useSyncExternalStore(subscribeEconomyUnit, preferredEconomyUnit, () => null);

  const save = useMutation({
    mutationFn: (change: { unit_system?: string; currency?: string }) => updateHouseholdSettings(change),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["household"] }),
  });

  return (
    <section className="panel">
      <h2>Regional</h2>

      <h3>Household</h3>
      <p className="field-hint">
        {isOwner
          ? "For everyone in the household, here and on every phone, unless someone chooses otherwise on their own phone."
          : "Set by the household's owners, for everyone in the household."}
      </p>
      <label style={{ maxWidth: "320px", marginBottom: "16px" }}>
        Measurement System
        <select
          value={units}
          disabled={!isOwner || save.isPending}
          onChange={(e) => save.mutate({ unit_system: e.target.value })}
        >
          {UNIT_SYSTEMS.map((u) => (
            <option key={u.value} value={u.value}>
              {u.label}
            </option>
          ))}
        </select>
      </label>
      <label style={{ maxWidth: "320px", marginBottom: "8px" }}>
        Currency
        <select
          value={currency}
          disabled={!isOwner || save.isPending}
          onChange={(e) => save.mutate({ currency: e.target.value })}
        >
          <option value="">Not set (each phone uses its region's)</option>
          {currencyChoices(currency).map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint" style={{ marginTop: 0 }}>
        Amounts are not converted; this only changes how money is shown.
      </p>
      {save.isError && <p className="form-error">Couldn't save. Please try again.</p>}

      <h3 style={{ marginTop: "28px" }}>This browser</h3>
      <label style={{ maxWidth: "320px", marginBottom: "8px" }}>
        Fuel economy
        <select
          value={economy ?? ""}
          onChange={(e) => setPreferredEconomyUnit((e.target.value || null) as EconomyUnit | null)}
        >
          <option value="">Automatic (follows units)</option>
          {ECONOMY_UNITS.map((u) => (
            <option key={u} value={u}>
              {economyMenuLabel(u)}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint" style={{ marginTop: 0 }}>
        How fuel economy is shown in this browser. L/100 km counts down: a smaller number is better.
      </p>
    </section>
  );
}
