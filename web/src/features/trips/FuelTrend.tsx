// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// The fill-up trend (Vikunja #210): the chip on each fill-up in the fuel log
// and the dialog after adding one, as the mobile apps show them. The numbers
// come from lib/fuelTrend.ts, a port of the apps' shared FuelEconomyTrend.

import { useEffect, useRef } from "react";
import { economyUnitLabel, type UnitSystem } from "../../lib/costs";
import { usesKilometres, usesLitres } from "../../lib/units";
import { formatMoney } from "../../lib/format";
import {
  signedChange,
  type EconomyComparison,
  type EconomyTrend,
  type FillUpCelebration,
  type FillUpSaved,
  type FillUpScorecard,
} from "../../lib/fuelTrend";
import { locale, t } from "../../i18n/index.ts";

const ARROW: Record<EconomyTrend, string> = { better: "▲", worse: "▼", same: "–" };
const LABEL: Record<EconomyTrend, string> = { better: t("Better"), worse: t("Worse"), same: t("About the same") };
const VERSUS: Record<EconomyTrend, string> = {
  better: t("Better than the fill-up before"),
  worse: t("Worse than the fill-up before"),
  same: t("About the same as the fill-up before"),
};

/** An arrow and the change, coloured: green better, red worse, grey about the same. */
export function TrendChip({ comparison, units }: { comparison: EconomyComparison; units: UnitSystem }) {
  const change = `${signedChange(comparison.change)} ${economyUnitLabel(units)}`;
  return (
    <span className={`fuel-trend fuel-trend-${comparison.trend}`} title={VERSUS[comparison.trend]}>
      <span aria-hidden="true">{ARROW[comparison.trend]}</span>
      <span className="visually-hidden">{LABEL[comparison.trend]}, </span>
      {change}
    </span>
  );
}

const BANNER: Record<Exclude<FillUpCelebration, "none">, { title: string; symbol: string }> = {
  personal_best: { title: t("New personal best!"), symbol: "🏆 " },
  improved: { title: t("You've improved!"), symbol: "★ " },
  same: { title: t("About the same as last time"), symbol: "" },
  worse: { title: t("Every tank is different"), symbol: "" },
};

const withUnit = (c: EconomyComparison | null, units: UnitSystem) =>
  c ? `${signedChange(c.change)} ${economyUnitLabel(units)}` : null;

function bannerDetail(
  celebration: FillUpCelebration,
  assetName: string,
  vsLast: string | null,
  vsAverage: string | null,
): string | null {
  switch (celebration) {
    case "personal_best":
      return t("Your best ever for {name}", { name: assetName });
    case "improved":
      return vsLast && t("{change} over your last fill-up", { change: vsLast });
    case "same":
      return vsLast && t("{change} against your last fill-up", { change: vsLast });
    case "worse":
      return vsAverage
        ? t("{change} against your recent average", { change: vsAverage })
        : vsLast && t("{change} against your last fill-up", { change: vsLast });
    default:
      return null;
  }
}

function Scorecard({ card, saved, units, assetName }: { card: FillUpScorecard; saved: FillUpSaved; units: UnitSystem; assetName: string }) {
  const feedback = saved.feedback!;
  const km = usesKilometres(units);
  const litres = usesLitres(units);
  const vsLast = withUnit(feedback.vsPrevious, units);
  const cells: { label: string; value: string; tone?: EconomyTrend }[] = [
    { label: t("Distance"), value: `${Math.round(card.distance).toLocaleString(locale())} ${km ? "km" : "mi"}` },
  ];
  if (card.costPerDistance != null) cells.push({ label: km ? t("Cost per km") : t("Cost per mile"), value: formatMoney(card.costPerDistance) });
  if (card.priceChange != null) {
    const flat = Math.abs(card.priceChange) < 0.005;
    cells.push({
      label: litres ? t("Price per litre") : t("Price per gallon"),
      value: flat ? formatMoney(0) : `${card.priceChange > 0 ? "+" : "−"}${formatMoney(Math.abs(card.priceChange))}`,
      // Cheaper is the good direction for a price.
      tone: flat ? undefined : card.priceChange < 0 ? "better" : "worse",
    });
  }
  if (feedback.vsPrevious && vsLast) cells.push({ label: t("vs last fill-up"), value: vsLast, tone: feedback.vsPrevious.trend });
  const banner = card.celebration === "none" ? null : BANNER[card.celebration];
  const detail = bannerDetail(card.celebration, assetName, vsLast, withUnit(feedback.vsRecentAverage, units));
  return (
    <>
      {banner && (
        <div className={`fill-up-banner fill-up-banner-${card.celebration}`}>
          <strong>
            <span aria-hidden="true">{banner.symbol}</span>
            {banner.title}
          </strong>
          {detail && <div>{detail}</div>}
        </div>
      )}
      <dl className="fill-up-stats">
        {cells.map((c) => (
          <div key={c.label}>
            <dt>{c.label}</dt>
            <dd className={c.tone ? `fuel-trend-${c.tone}` : undefined}>{c.value}</dd>
          </div>
        ))}
      </dl>
      {card.streak >= 2 && <p className="fill-up-streak">{t("{n} better fill-ups in a row", { n: card.streak })}</p>}
    </>
  );
}

/** After adding a fill-up: a scorecard that stays until OK (the owner's call, #210), as on the
 * phones: the economy large, then distance, cost per mile, the price and economy against the last
 * fill-up, and a banner that cheers an improvement or a personal best. No sound on the web.
 * Escape counts as OK. */
export function FillUpSavedDialog({
  saved,
  units,
  assetName,
  onOk,
}: {
  saved: FillUpSaved;
  units: UnitSystem;
  assetName: string;
  onOk: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const feedback = saved.feedback;
  const best = saved.scorecard?.celebration === "personal_best";
  return (
    <dialog ref={ref} className={`fill-up-saved${best ? " fill-up-best" : ""}`} aria-labelledby="fill-up-saved-title" onClose={onOk}>
      {saved.kind === "reading" && feedback ? (
        <>
          <h3 id="fill-up-saved-title" className="fill-up-label">
            {t("This fill-up")}
          </h3>
          <p className="fill-up-saved-economy">
            {feedback.economy.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
            <small> {economyUnitLabel(units)}</small>
          </p>
          {saved.scorecard && <Scorecard card={saved.scorecard} saved={saved} units={units} assetName={assetName} />}
        </>
      ) : (
        <>
          <h3 id="fill-up-saved-title">{t("Fill-up saved")}</h3>
          {saved.kind === "first_full" ? (
            <p>{t("Fuel economy is worked out from one full tank to the next, so it starts at your next full fill-up.")}</p>
          ) : saved.kind === "partial" ? (
            <p>{t("A partial fill-up has no fuel economy of its own: it counts toward your next full tank.")}</p>
          ) : (
            <p>
              {t("No fuel economy for this fill-up: it needs the odometer and the amount of fuel, on this fill-up and the ones since your last full tank.")}
            </p>
          )}
        </>
      )}
      <div className="form-actions">
        <button type="button" autoFocus onClick={() => ref.current?.close()}>
          {t("OK")}
        </button>
      </div>
    </dialog>
  );
}
