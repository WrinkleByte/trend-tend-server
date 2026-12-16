// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Each fill-up's fuel economy against the one before it and the recent average,
// and what to say after saving one (Vikunja #210). A port of the apps' shared
// FuelEconomyTrend, on the same mpgSeries, so the web shows the numbers they do
// (fuelTrend.test.ts runs their test fixture).

import { economyForDisplay, mpgSeries, type FuelLogLike, type UnitSystem } from "./costs.ts";

export type EconomyTrend = "better" | "worse" | "same";

/** One reading against a baseline, in the display unit. `change` is the
 * displayed reading minus the displayed baseline, with its sign. */
export interface EconomyComparison {
  baseline: number;
  change: number;
  trend: EconomyTrend;
}

export interface FuelEconomyFeedback {
  fuelLogId: string;
  economy: number;
  vsPrevious: EconomyComparison | null;
  /** Against the average of up to AVERAGE_WINDOW readings before it; only with two or more. */
  vsRecentAverage: EconomyComparison | null;
  recentAverageCount: number;
}

export type FillUpSavedKind = "reading" | "first_full" | "partial" | "no_reading";

export interface FillUpSaved {
  kind: FillUpSavedKind;
  feedback: FuelEconomyFeedback | null;
}

/** A change smaller than this share of the baseline reads as "about the same". */
export const SAME_BAND = 0.02;
/** How many earlier readings the recent average covers (the drop alert's trailing window). */
export const AVERAGE_WINDOW = 5;

/** currentMpg against baselineMpg (US mpg, as stored), shown in `system`'s unit. */
export function compareEconomy(currentMpg: number, baselineMpg: number, system: UnitSystem): EconomyComparison {
  const trend: EconomyTrend =
    baselineMpg <= 0 || Math.abs(currentMpg - baselineMpg) < SAME_BAND * baselineMpg
      ? "same"
      : currentMpg > baselineMpg
        ? "better"
        : "worse";
  const baseline = economyForDisplay(baselineMpg, system);
  return { baseline, change: economyForDisplay(currentMpg, system) - baseline, trend };
}

/** Every fill-up with a reading, by fuel log id. */
export function fuelTrends(logs: FuelLogLike[], system: UnitSystem): Map<string, FuelEconomyFeedback> {
  const points = mpgSeries(logs);
  const out = new Map<string, FuelEconomyFeedback>();
  points.forEach((point, i) => {
    const before = points.slice(Math.max(0, i - AVERAGE_WINDOW), i);
    const previous = before.at(-1);
    const average = before.length >= 2 ? before.reduce((s, p) => s + p.mpg, 0) / before.length : null;
    out.set(point.fuelLogId, {
      fuelLogId: point.fuelLogId,
      economy: economyForDisplay(point.mpg, system),
      vsPrevious: previous ? compareEconomy(point.mpg, previous.mpg, system) : null,
      vsRecentAverage: average != null ? compareEconomy(point.mpg, average, system) : null,
      recentAverageCount: average != null ? before.length : 0,
    });
  });
  return out;
}

/** What to show after `savedLogId` was saved, given all the asset's fuel logs (it included). */
export function afterSave(logs: FuelLogLike[], savedLogId: string, system: UnitSystem): FillUpSaved | null {
  const saved = logs.find((l) => l.id === savedLogId);
  if (!saved) return null;
  const feedback = fuelTrends(logs, system).get(savedLogId);
  if (feedback) return { kind: "reading", feedback };
  if (!saved.is_fill_up) return { kind: "partial", feedback: null };
  if (saved.odometer_reading == null) return { kind: "no_reading", feedback: null };
  const earlierFull = logs.some(
    (l) =>
      l.id !== savedLogId &&
      l.is_fill_up &&
      l.odometer_reading != null &&
      (l.performed_at < saved.performed_at ||
        (l.performed_at === saved.performed_at && l.odometer_reading < saved.odometer_reading!)),
  );
  return { kind: earlierFull ? "no_reading" : "first_full", feedback: null };
}

/** A change with its sign, to one decimal: "+1.8", "−2.4" (a true minus sign). */
export function signedChange(change: number, locale?: string): string {
  const fmt = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const digits = fmt.format(Math.abs(change));
  if (digits === fmt.format(0)) return digits;
  return (change > 0 ? "+" : "−") + digits;
}
