// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/** Common ones first, then every other currency the browser knows, by name. */
const COMMON = ["USD", "EUR", "GBP", "CAD", "AUD", "NZD", "JPY", "BRL", "MXN", "CHF"];

export interface CurrencyChoice {
  code: string;
  label: string;
}

/** "Euro (EUR)", as the phones' currency_option shows it. `current` is kept even if unknown here. */
export function currencyChoices(current = "", locale?: string): CurrencyChoice[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("currency") ?? [];
  } catch {
    all = [];
  }
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(locale ? [locale] : undefined, { type: "currency" });
  } catch {
    names = null;
  }
  const label = (code: string) => `${names?.of(code) ?? code} (${code})`;
  const rest = [...new Set([...all, ...(current ? [current] : [])])]
    .filter((c) => !COMMON.includes(c))
    .map((code) => ({ code, label: label(code) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...COMMON.map((code) => ({ code, label: label(code) })), ...rest];
}
