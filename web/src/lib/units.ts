import { t } from "../i18n/index.ts";
// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Units, as the phones do them (shared/.../domain/UnitFormatter.kt). Everything
 * is stored in miles, US gallons, price per US gallon and miles per US gallon;
 * only what's shown and typed changes.
 *
 * - imperial: miles, gallons, US mpg
 * - metric: kilometres, litres, km/L (or L/100 km)
 * - uk: miles, litres, UK mpg (imperial gallons), as UK pumps and road signs do
 */
export type UnitSystem = "imperial" | "metric" | "uk";

export type EconomyUnit = "us_mpg" | "uk_mpg" | "l_per_100km" | "km_per_l";

export const ECONOMY_UNITS: EconomyUnit[] = ["us_mpg", "uk_mpg", "km_per_l", "l_per_100km"];

export const KM_PER_MILE = 1.609344;
export const LITERS_PER_US_GALLON = 3.785411784;
const LITERS_PER_UK_GALLON = 4.54609;
const L100KM_TIMES_MPG = (100 * LITERS_PER_US_GALLON) / KM_PER_MILE;

/** The asset's own setting, else the household's, else imperial: as on mobile, minus its per-device preference. */
export function effectiveUnitSystem(assetOverride: string | null | undefined, householdSetting: unknown): UnitSystem {
  const pick = (v: unknown): UnitSystem | null => (v === "metric" || v === "imperial" || v === "uk" ? v : null);
  return pick(assetOverride) ?? pick(householdSetting) ?? "imperial";
}

export const usesKilometres = (system: UnitSystem) => system === "metric";
export const usesLitres = (system: UnitSystem) => system !== "imperial";

export function defaultEconomyUnit(system: UnitSystem): EconomyUnit {
  return system === "metric" ? "km_per_l" : system === "uk" ? "uk_mpg" : "us_mpg";
}

// --- this browser's choice of economy unit, like each phone's own setting ---

const STORAGE_KEY = "wrinklebyte.fuelEconomyUnit";
const CHANGED = "wrinklebyte-economy-unit";

export function preferredEconomyUnit(): EconomyUnit | null {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return ECONOMY_UNITS.includes(v as EconomyUnit) ? (v as EconomyUnit) : null;
  } catch {
    return null;
  }
}

/** Null goes back to the unit system's own. */
export function setPreferredEconomyUnit(unit: EconomyUnit | null): void {
  try {
    if (unit) globalThis.localStorage?.setItem(STORAGE_KEY, unit);
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // Private browsing without storage: the choice lasts until the page reloads.
  }
  globalThis.dispatchEvent?.(new Event(CHANGED));
}

export function subscribeEconomyUnit(onChange: () => void): () => void {
  globalThis.addEventListener?.(CHANGED, onChange);
  globalThis.addEventListener?.("storage", onChange);
  return () => {
    globalThis.removeEventListener?.(CHANGED, onChange);
    globalThis.removeEventListener?.("storage", onChange);
  };
}

export function economyUnit(system: UnitSystem, preferred: EconomyUnit | null = preferredEconomyUnit()): EconomyUnit {
  return preferred ?? defaultEconomyUnit(system);
}

// --- economy ---

/** Miles per US gallon (as stored) in the unit shown. 0 or less stays 0, since L/100 km divides by it. */
export function economyInUnit(mpg: number, unit: EconomyUnit): number {
  switch (unit) {
    case "us_mpg":
      return mpg;
    case "uk_mpg":
      return (mpg * LITERS_PER_UK_GALLON) / LITERS_PER_US_GALLON;
    case "km_per_l":
      return (mpg * KM_PER_MILE) / LITERS_PER_US_GALLON;
    case "l_per_100km":
      return mpg > 0 ? L100KM_TIMES_MPG / mpg : 0;
  }
}

export function economyForDisplay(mpg: number, system: UnitSystem): number {
  return economyInUnit(mpg, economyUnit(system));
}

export function economyLabelFor(unit: EconomyUnit): string {
  return unit === "l_per_100km" ? t("L/100 km") : unit === "km_per_l" ? "km/L" : "mpg";
}

export function economyUnitLabel(system: UnitSystem): string {
  return economyLabelFor(economyUnit(system));
}

/** For a menu: the two mpg units need telling apart. */
export function economyMenuLabel(unit: EconomyUnit): string {
  return unit === "us_mpg" ? t("mpg (US)") : unit === "uk_mpg" ? t("mpg (UK)") : economyLabelFor(unit);
}

/** False for L/100 km, where a smaller number is the better one. */
export function higherIsBetter(system: UnitSystem): boolean {
  return economyUnit(system) !== "l_per_100km";
}

// --- distance, volume, price ---

export const distanceLabel = (system: UnitSystem) => (usesKilometres(system) ? "km" : "mi");
export const volumeLabel = (system: UnitSystem) => (usesLitres(system) ? "L" : "gal");
export const volumeName = (system: UnitSystem) => (usesLitres(system) ? t("Litres") : t("Gallons"));

/** Miles to the distance shown (not rounded: callers round as they display). */
export function distanceForDisplay(miles: number, system: UnitSystem): number {
  return usesKilometres(system) ? miles * KM_PER_MILE : miles;
}

/** A whole-number reading typed in the distance shown, back to whole miles for storage. */
export function distanceToMiles(value: number, system: UnitSystem): number {
  return usesKilometres(system) ? Math.round(value / KM_PER_MILE) : Math.round(value);
}

/** A distance typed in the unit shown, back to miles without rounding (trips keep tenths). */
export function distanceToMilesExact(value: number, system: UnitSystem): number {
  return usesKilometres(system) ? value / KM_PER_MILE : value;
}

/** A stored odometer reading, in whole display units. */
export function readingForDisplay(miles: number, system: UnitSystem): number {
  return Math.round(distanceForDisplay(miles, system));
}

export function volumeForDisplay(gallons: number, system: UnitSystem): number {
  return usesLitres(system) ? gallons * LITERS_PER_US_GALLON : gallons;
}

export function volumeToGallons(value: number, system: UnitSystem): number {
  return usesLitres(system) ? value / LITERS_PER_US_GALLON : value;
}

/** A price per US gallon to the one shown: per litre wherever litres are. */
export function pricePerVolumeForDisplay(perGallon: number, system: UnitSystem): number {
  return usesLitres(system) ? perGallon / LITERS_PER_US_GALLON : perGallon;
}

export function pricePerVolumeToPerGallon(value: number, system: UnitSystem): number {
  return usesLitres(system) ? value * LITERS_PER_US_GALLON : value;
}

export function perKilometre(perMile: number): number {
  return perMile / KM_PER_MILE;
}

/** A number for a form field: enough decimals to survive a round trip, without float noise. */
export function fieldValue(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

/** Inverse of [economyInUnit]: a value typed in `unit`, back to miles per US gallon. */
export function economyToMpg(value: number, unit: EconomyUnit): number {
  switch (unit) {
    case "us_mpg":
      return value;
    case "uk_mpg":
      return (value * LITERS_PER_US_GALLON) / LITERS_PER_UK_GALLON;
    case "km_per_l":
      return (value * LITERS_PER_US_GALLON) / KM_PER_MILE;
    case "l_per_100km":
      return value > 0 ? L100KM_TIMES_MPG / value : 0;
  }
}

// --- usage: hours for equipment, distance for everything else (as the apps' schedules and records) ---

export const usageLabel = (assetType: string, system: UnitSystem) => (assetType === "equipment" ? "hrs" : distanceLabel(system));

export function usageForDisplay(stored: number, assetType: string, system: UnitSystem): number {
  return assetType === "equipment" ? stored : readingForDisplay(stored, system);
}

export function usageToStored(value: number, assetType: string, system: UnitSystem): number {
  return assetType === "equipment" ? Math.round(value) : distanceToMiles(value, system);
}

/**
 * The value to save for an edited field shown converted. Unchanged text keeps
 * the stored value exactly, so opening and saving a record never nudges a
 * number through a rounding round trip; changed text is converted back.
 */
export function storedUnlessUnchanged<T>(text: string, shownAtStart: string, stored: T, convert: (value: number) => T): T | null {
  if (text.trim() === "") return null;
  if (text === shownAtStart) return stored;
  const n = Number(text);
  return Number.isFinite(n) ? convert(n) : stored;
}
