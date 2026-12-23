// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { locale } from "../i18n/index.ts";

let moneyCurrency = "USD";

/** The household's currency (ISO 4217, server setting "currency", #203), or USD when the
 * household has none. Set by Layout whenever the household loads. Display only: amounts
 * are never converted. */
export function setMoneyCurrency(code: string | null | undefined): void {
  moneyCurrency = typeof code === "string" && /^[A-Za-z]{3}$/.test(code) ? code.toUpperCase() : "USD";
}

/** "$1,234.50" (or "1.234,50 €" for a household in EUR). Costs arrive from the API as decimal strings. */
export function formatMoney(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString(locale(), {
    style: "currency",
    currency: moneyCurrency,
  });
}

/** "Oct 5, 2026" from a YYYY-MM-DD date. Parsed as a local date: handing the
 * bare string to Date() reads it as UTC midnight, which shows the previous
 * day anywhere west of Greenwich. */
export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(y, m - 1, d).toLocaleDateString(locale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** "Nov 16, 2026, 8:47 PM" in the viewer's own time zone, from a full ISO
 * timestamp ("2026-11-16T20:47:58.557619Z"). */
export function formatDateTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return "";
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return date.toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });
}
