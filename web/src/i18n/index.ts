// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The web app's languages, the same seven as the phones plus English. The key
 * is the English text itself (as on iPhone), with {name} placeholders. A
 * missing translation shows the English. Translations are AI drafts, fixed
 * from support tickets (see the apps' translations-ai-only policy).
 *
 * The language is this browser's choice (Settings > Regional), else the
 * browser's own language when it's one of these, else English. Changing it
 * reloads the page, so t() is a plain function usable anywhere.
 */

export interface Language {
  tag: string;
  /** In its own language, as language pickers show it. */
  name: string;
}

export const LANGUAGES: Language[] = [
  { tag: "en", name: "English" },
  { tag: "de", name: "Deutsch" },
  { tag: "es", name: "Español" },
  { tag: "fr", name: "Français" },
  { tag: "it", name: "Italiano" },
  { tag: "nl", name: "Nederlands" },
  { tag: "pt-BR", name: "Português (Brasil)" },
  { tag: "ja", name: "日本語" },
];

type Table = Record<string, string>;

/** Each language is its own download, fetched once at start-up (loadLanguage). */
const LOADERS: Record<string, () => Promise<{ default: Table }>> = {
  de: () => import("./locales/de.ts"),
  es: () => import("./locales/es.ts"),
  fr: () => import("./locales/fr.ts"),
  it: () => import("./locales/it.ts"),
  ja: () => import("./locales/ja.ts"),
  nl: () => import("./locales/nl.ts"),
  "pt-BR": () => import("./locales/pt-BR.ts"),
};

let table: Table = {};

const STORAGE_KEY = "wrinklebyte.language";

export function chosenLanguage(): string | null {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
    return LANGUAGES.some((l) => l.tag === v) ? v : null;
  } catch {
    return null;
  }
}

/** The best of ours for a list of browser languages ("pt-PT" and "pt" get Brazilian Portuguese). */
export function matchLanguage(preferred: readonly string[]): string {
  for (const want of preferred) {
    const lower = want.toLowerCase();
    const exact = LANGUAGES.find((l) => l.tag.toLowerCase() === lower);
    if (exact) return exact.tag;
    const base = lower.split("-")[0];
    const sameBase = LANGUAGES.find((l) => l.tag.toLowerCase().split("-")[0] === base);
    if (sameBase) return sameBase.tag;
  }
  return "en";
}

let current: string = chosenLanguage() ?? matchLanguage(globalThis.navigator?.languages ?? []);

export function currentLanguage(): string {
  return current;
}

/**
 * Fetches the current language's translations. main.tsx awaits this before
 * importing the rest of the app, so text made when a module loads (menus,
 * labels in constants) is already translated. English needs nothing.
 */
export async function loadLanguage(): Promise<void> {
  const load = LOADERS[current];
  if (!load) return;
  try {
    table = (await load()).default;
  } catch {
    // Offline before this language was ever cached: English until the next load.
    table = {};
  }
}

/** For tests. */
export async function useLanguageForTesting(tag: string): Promise<void> {
  current = tag;
  table = {};
  await loadLanguage();
}

/** Null goes back to the browser's language. Reloads, so every screen redraws in it. */
export function setLanguage(tag: string | null): void {
  try {
    if (tag) globalThis.localStorage?.setItem(STORAGE_KEY, tag);
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // No storage (private browsing): lasts until the page reloads.
  }
  current = tag ?? matchLanguage(globalThis.navigator?.languages ?? []);
  globalThis.location?.reload();
}

/**
 * The locale for numbers and dates: the browser's own when it's the chosen
 * language (keeping its region, e.g. en-GB dates), else the chosen language.
 */
export function locale(): string {
  const browser = globalThis.navigator?.language;
  if (browser && browser.toLowerCase().split("-")[0] === current.toLowerCase().split("-")[0]) return browser;
  return current;
}

/** A placeholder's value; a missing one shows as nothing. Numbers are formatted for the language. */
export type Value = string | number | null | undefined;

function fill(text: string, vars?: Record<string, Value>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in vars)) return whole;
    const v = vars[name];
    return v == null ? "" : typeof v === "number" ? v.toLocaleString(locale()) : v;
  });
}

/** `english` in the current language, with {name} placeholders filled in. */
export function t(english: string, vars?: Record<string, Value>): string {
  return fill(table[english] || english, vars);
}

/**
 * A count with its words: `one` for the languages' singular, `other` for the
 * rest (both English keys, each translated on its own). {n} is the count.
 */
export function plural(n: number, one: string, other: string, vars?: Record<string, Value>): string {
  const category = new Intl.PluralRules(current).select(n);
  return t(category === "one" ? one : other, { n, ...vars });
}

/** A number with exactly `digits` decimals, written the language's way: 7.8 or 7,8. */
export function fixed(n: number, digits: number): string {
  return n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
