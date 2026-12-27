// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Every stylesheet is well-formed, and no merge left conflict markers behind.
// An unclosed "{" makes the browser drop everything after it; the build
// doesn't complain, so a bad merge once shipped a page without its layout
// (2026-12-26). Run with `npm test`.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const SRC = new URL(".", import.meta.url).pathname;

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, ext);
    return ext.test(name) ? [path] : [];
  });
}

/** Line of the first brace problem, or null when every "{" is closed. */
export function braceProblem(css: string): string | null {
  const text = css
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (s) => " ".repeat(s.length));
  let depth = 0;
  let line = 1;
  for (const ch of text) {
    if (ch === "\n") line++;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) return `an extra "}" on line ${line}`;
  }
  return depth === 0 ? null : `${depth} "{" never closed`;
}

test("braceProblem finds an unclosed rule", () => {
  assert.equal(braceProblem(".a { color: red; }\n/* { */ .b { content: '}'; }"), null);
  assert.equal(braceProblem(".a { color: red;\n.b { color: blue; }"), '1 "{" never closed');
  assert.equal(braceProblem(".a { }\n}"), 'an extra "}" on line 2');
});

test("every stylesheet closes every rule", () => {
  const sheets = files(SRC, /\.css$/);
  assert.ok(sheets.length > 0);
  for (const path of sheets) {
    assert.equal(braceProblem(readFileSync(path, "utf8")), null, path);
  }
});

test("no merge conflict markers in the source", () => {
  for (const path of files(SRC, /\.(css|ts|tsx|json)$/)) {
    const marker = readFileSync(path, "utf8").match(/^(<{7}|={7}|>{7})( |$)/m);
    assert.equal(marker, null, `${path} has a conflict marker`);
  }
});
