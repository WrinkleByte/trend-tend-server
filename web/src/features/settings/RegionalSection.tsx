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
import { LANGUAGES, chosenLanguage, locale, setLanguage, t } from "../../i18n/index.ts";

const UNIT_SYSTEMS: { value: UnitSystem; label: string }[] = [
  { value: "imperial", label: t("Imperial (mi, gal, mpg)") },
  { value: "metric", label: t("Metric (km, L, km/L)") },
  { value: "uk", label: t("UK (mi, L, UK mpg)") },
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
      <h2>{t("Regional")}</h2>

      <h3>{t("Household")}</h3>
      <p className="field-hint">
        {isOwner
          ? t("For everyone in the household, here and on every phone, unless someone chooses otherwise on their own phone.")
          : t("Set by the household's owners, for everyone in the household.")}
      </p>
      <label style={{ maxWidth: "320px", marginBottom: "16px" }}>
        {t("Measurement System")}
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
        {t("Currency")}
        <select
          value={currency}
          disabled={!isOwner || save.isPending}
          onChange={(e) => save.mutate({ currency: e.target.value })}
        >
          <option value="">{t("Not set (each phone uses its region's)")}</option>
          {currencyChoices(currency, locale()).map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint" style={{ marginTop: 0 }}>
        {t("Amounts are not converted; this only changes how money is shown.")}
      </p>
      {save.isError && <p className="form-error">{t("Couldn't save. Please try again.")}</p>}

      <h3 style={{ marginTop: "28px" }}>{t("This browser")}</h3>
      <label style={{ maxWidth: "320px", marginBottom: "8px" }}>
        {t("Language")}
        <select value={chosenLanguage() ?? ""} onChange={(e) => setLanguage(e.target.value || null)}>
          <option value="">{t("Automatic (browser's language)")}</option>
          {LANGUAGES.map((l) => (
            <option key={l.tag} value={l.tag} lang={l.tag}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint" style={{ marginTop: 0 }}>
        {t("The phones choose their own language in their settings. Translations other than English are machine-made; tell us if something reads wrong.")}
      </p>
      <label style={{ maxWidth: "320px", marginBottom: "8px" }}>
        {t("Fuel economy")}
        <select
          value={economy ?? ""}
          onChange={(e) => setPreferredEconomyUnit((e.target.value || null) as EconomyUnit | null)}
        >
          <option value="">{t("Automatic (follows units)")}</option>
          {ECONOMY_UNITS.map((u) => (
            <option key={u} value={u}>
              {economyMenuLabel(u)}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint" style={{ marginTop: 0 }}>
        {t("How fuel economy is shown in this browser. L/100 km counts down: a smaller number is better.")}
      </p>
    </section>
  );
}
