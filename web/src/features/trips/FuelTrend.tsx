// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// The fill-up trend (Vikunja #210): the chip on each fill-up in the fuel log
// and the dialog after adding one, as the mobile apps show them. The numbers
// come from lib/fuelTrend.ts, a port of the apps' shared FuelEconomyTrend.

import { useEffect, useRef } from "react";
import { economyUnitLabel, type UnitSystem } from "../../lib/costs";
import { signedChange, type EconomyComparison, type EconomyTrend, type FillUpSaved } from "../../lib/fuelTrend";

const ARROW: Record<EconomyTrend, string> = { better: "▲", worse: "▼", same: "–" };
const LABEL: Record<EconomyTrend, string> = { better: "Better", worse: "Worse", same: "About the same" };

const economy = (value: number, units: UnitSystem) =>
  `${value.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${economyUnitLabel(units)}`;

/** An arrow and the change, coloured: green better, red worse, grey about the same. */
export function TrendChip({ comparison, units }: { comparison: EconomyComparison; units: UnitSystem }) {
  const change = `${signedChange(comparison.change)} ${economyUnitLabel(units)}`;
  return (
    <span className={`fuel-trend fuel-trend-${comparison.trend}`} title={`${LABEL[comparison.trend]} than the fill-up before`}>
      <span aria-hidden="true">{ARROW[comparison.trend]}</span>
      <span className="visually-hidden">{LABEL[comparison.trend]}, </span>
      {change}
    </span>
  );
}

function Line({ comparison, units, children }: { comparison: EconomyComparison; units: UnitSystem; children: string }) {
  return (
    <p className={`fuel-trend-line fuel-trend-${comparison.trend}`}>
      <span aria-hidden="true">{ARROW[comparison.trend]} </span>
      <span className="visually-hidden">{LABEL[comparison.trend]}: </span>
      <strong>
        {signedChange(comparison.change)} {economyUnitLabel(units)}
      </strong>{" "}
      {children} ({economy(comparison.baseline, units)})
    </p>
  );
}

/** After adding a fill-up: stays until OK (the owner's call, #210). Escape counts as OK. */
export function FillUpSavedDialog({ saved, units, onOk }: { saved: FillUpSaved; units: UnitSystem; onOk: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const feedback = saved.feedback;
  return (
    <dialog ref={ref} className="fill-up-saved" aria-labelledby="fill-up-saved-title" onClose={onOk}>
      <h3 id="fill-up-saved-title">Fill-up saved</h3>
      {saved.kind === "reading" && feedback ? (
        <>
          <p className="fill-up-saved-economy">This fill-up: {economy(feedback.economy, units)}</p>
          {feedback.vsPrevious && (
            <Line comparison={feedback.vsPrevious} units={units}>
              vs your last fill-up
            </Line>
          )}
          {feedback.vsRecentAverage && (
            <Line comparison={feedback.vsRecentAverage} units={units}>
              {`vs your average over the last ${feedback.recentAverageCount} fill-ups`}
            </Line>
          )}
        </>
      ) : saved.kind === "first_full" ? (
        <p>Fuel economy is worked out from one full tank to the next, so it starts at your next full fill-up.</p>
      ) : saved.kind === "partial" ? (
        <p>A partial fill-up has no fuel economy of its own: it counts toward your next full tank.</p>
      ) : (
        <p>
          No fuel economy for this fill-up: it needs the odometer and the amount of fuel, on this fill-up and the ones
          since your last full tank.
        </p>
      )}
      <div className="form-actions">
        <button type="button" autoFocus onClick={() => ref.current?.close()}>
          OK
        </button>
      </div>
    </dialog>
  );
}
