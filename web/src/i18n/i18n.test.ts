// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LANGS, allKeys, load, problems } from "../../scripts/i18n.mjs";
import { LANGUAGES, fixed, matchLanguage, plural, t, useLanguageForTesting } from "./index.ts";

test("every language has every key, with the same placeholders", () => {
  const keys = allKeys();
  assert.ok(keys.size > 700, `only ${keys.size} keys found`);
  for (const lang of LANGS) {
    const missing = problems(lang, keys).filter((p) => !p.startsWith("unused"));
    assert.deepEqual(missing, [], `${lang}: run "node scripts/i18n.mjs check -v"`);
  }
});

test("the built tables match the translation files (node scripts/i18n.mjs build)", async () => {
  const keys = allKeys();
  for (const lang of LANGS) {
    const built = (await import(`./locales/${lang}.ts`)).default as Record<string, string>;
    const source = Object.fromEntries(Object.entries(load(lang)).filter(([k, v]) => keys.has(k) && (v as string).trim()));
    assert.deepEqual(built, source, `${lang} is stale`);
  }
});

test("the picker offers English and every translated language", () => {
  assert.deepEqual(LANGUAGES.map((l) => l.tag).sort(), ["en", ...LANGS].sort());
  for (const lang of LANGS) assert.ok(fs.existsSync(new URL(`./locales/${lang}.ts`, import.meta.url)));
});

test("a browser language picks the closest one we have", () => {
  assert.equal(matchLanguage(["de-AT", "en"]), "de");
  assert.equal(matchLanguage(["pt-PT"]), "pt-BR");
  assert.equal(matchLanguage(["zh-CN", "fr-CA"]), "fr");
  assert.equal(matchLanguage(["zh-CN"]), "en");
  assert.equal(matchLanguage([]), "en");
});

test("translations, placeholders, plurals and numbers follow the language", async () => {
  await useLanguageForTesting("de");
  assert.equal(t("Regional"), "Regionales");
  assert.equal(t("Household: {name}", { name: "Müller" }), "Haushalt: Müller");
  assert.equal(plural(1, "{n} fill-up", "{n} fill-ups"), "1 Tankvorgang");
  assert.equal(plural(1234, "{n} fill-up", "{n} fill-ups"), "1.234 Tankvorgänge");
  assert.equal(fixed(7.84, 1), "7,8");
  assert.equal(t("Not a key anyone translated"), "Not a key anyone translated");
  await useLanguageForTesting("fr");
  // French counts 0 and 1 as singular.
  assert.equal(plural(0, "{n} fill-up", "{n} fill-ups"), "0 plein");
  await useLanguageForTesting("ja");
  assert.equal(plural(3, "{n} fill-up", "{n} fill-ups"), "給油3回");
  await useLanguageForTesting("en");
  assert.equal(plural(1, "{n} fill-up", "{n} fill-ups"), "1 fill-up");
  assert.equal(t("Due in {n} {unit}", { n: 1500, unit: "mi" }), "Due in 1,500 mi");
  assert.equal(t("Remove \"{file}\"?", { file: null }), "Remove \"\"?");
});
