// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Each fill-up's fuel economy against the one before it and the recent average,
// and what to say after saving one (Vikunja #210). A port of the apps' shared
// FuelEconomyTrend, on the same mpgSeries, so the web shows the numbers they do
// (fuelTrend.test.ts runs their test fixture).

import {
  distanceForDisplay,
  economyForDisplay,
  mpgSeries,
  pricePerVolumeForDisplay,
  type FuelLogLike,
  type UnitSystem,
} from "./costs.ts";
import { locale } from "../i18n/index.ts";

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

/** How a new reading is greeted: a cheer for an improvement or a personal best, never a scolding. */
export type FillUpCelebration = "personal_best" | "improved" | "same" | "worse" | "none";

/** The scorecard under a new reading, in the display units. Null fields are unknown and not shown.
 * `priceChange` is this fill-up's price per gallon or litre minus the last earlier one's (negative is
 * cheaper); `streak` counts the fill-ups in a row, ending here, that beat the one before them. */
export interface FillUpScorecard {
  distance: number;
  costPerDistance: number | null;
  priceChange: number | null;
  streak: number;
  celebration: FillUpCelebration;
}

export interface FillUpSaved {
  kind: FillUpSavedKind;
  feedback: FuelEconomyFeedback | null;
  scorecard?: FillUpScorecard | null;
}

/** A change smaller than this share of the baseline reads as "about the same". */
export const SAME_BAND = 0.02;
/** How many earlier readings the recent average covers (the drop alert's trailing window). */
export const AVERAGE_WINDOW = 5;
/** A personal best needs this many readings, this one included. */
export const BEST_MIN_READINGS = 3;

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
  if (feedback) return { kind: "reading", feedback, scorecard: scorecard(logs, saved, feedback, system) };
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

const num = (v: number | string | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The scorecard for `saved`, which has the reading `feedback` (the apps' FuelEconomyTrend.scorecard). */
function scorecard(logs: FuelLogLike[], saved: FuelLogLike, feedback: FuelEconomyFeedback, system: UnitSystem): FillUpScorecard {
  const sorted = logs
    .filter((l) => l.odometer_reading != null)
    .sort((a, b) =>
      a.performed_at < b.performed_at ? -1 : a.performed_at > b.performed_at ? 1 : a.odometer_reading! - b.odometer_reading!,
    );
  const at = sorted.findIndex((l) => l.id === saved.id);
  let previousFull = -1;
  for (let k = at - 1; k >= 0; k--) {
    if (sorted[k].is_fill_up) {
      previousFull = k;
      break;
    }
  }
  const interval = previousFull < 0 ? [] : sorted.slice(previousFull + 1, at + 1);
  const miles = (saved.odometer_reading ?? 0) - (previousFull >= 0 ? sorted[previousFull].odometer_reading! : 0);
  const distance = distanceForDisplay(miles, system);
  const costs = interval.map((l) => num(l.total_cost));
  const cost = interval.length && costs.every((c) => c != null) ? costs.reduce((s, c) => s! + c!, 0)! : null;
  const costPerDistance = cost != null && distance > 0 ? cost / distance : null;

  const price = num(saved.cost_per_gallon);
  let earlierPrice: number | null = null;
  for (let k = at - 1; k >= 0 && earlierPrice == null; k--) earlierPrice = num(sorted[k].cost_per_gallon);
  const priceChange =
    price != null && earlierPrice != null
      ? pricePerVolumeForDisplay(price, system) - pricePerVolumeForDisplay(earlierPrice, system)
      : null;

  const points = mpgSeries(logs);
  const index = points.findIndex((p) => p.fuelLogId === saved.id);
  let streak = 0;
  for (let k = index; k > 0 && compareEconomy(points[k].mpg, points[k - 1].mpg, "imperial").trend === "better"; k--) streak++;
  const others = points.filter((_, n) => n !== index);
  const best = points.length >= BEST_MIN_READINGS && others.length > 0 && points[index].mpg > Math.max(...others.map((p) => p.mpg));
  const celebration: FillUpCelebration = best
    ? "personal_best"
    : !feedback.vsPrevious
      ? "none"
      : feedback.vsPrevious.trend === "better"
        ? "improved"
        : feedback.vsPrevious.trend === "same"
          ? "same"
          : "worse";
  return { distance, costPerDistance, priceChange, streak, celebration };
}

/** A change with its sign, to one decimal: "+1.8", "−2.4" (a true minus sign). */
export function signedChange(change: number, loc: string = locale()): string {
  const fmt = new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const digits = fmt.format(Math.abs(change));
  if (digits === fmt.format(0)) return digits;
  return (change > 0 ? "+" : "−") + digits;
}
