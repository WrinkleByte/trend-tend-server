// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AssetType } from "../../api/types";
import { currentLanguage, t } from "../../i18n/index.ts";

export const ASSET_TYPES: { value: AssetType; label: string }[] = [
  { value: "vehicle", label: t("Vehicle") },
  { value: "equipment", label: t("Equipment") },
  { value: "property", label: t("Property") },
  { value: "home_system", label: t("Home System") },
  { value: "valuable", label: t("Valuable") },
];

/** "Vehicle" for "vehicle"; the key itself for a type this version doesn't know. */
export function assetTypeLabel(type: string): string {
  return ASSET_TYPES.find((a) => a.value === type)?.label ?? type;
}

/** The type as a word mid-sentence: lower case in English ("a new vehicle"); other languages keep their own capitals. */
export function assetTypeWord(type: string): string {
  const label = assetTypeLabel(type);
  return currentLanguage() === "en" ? label.toLowerCase() : label;
}

const STATUS: Record<string, string> = { active: t("active"), archived: t("retired"), disposed: t("disposed") };

/** The status pill's word: "active", "retired", "disposed". */
export function statusLabel(status: string): string {
  return STATUS[status] ?? status;
}
