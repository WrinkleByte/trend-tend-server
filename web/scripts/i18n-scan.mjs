// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Lists English in code that isn't in t(): string and template literals that read as prose.
//   node scripts/i18n-scan.mjs [--write] src/features ...   (--write wraps the plain string literals)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const write = process.argv.includes("--write");
const roots = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const SKIP_ATTR = new Set(["className", "to", "href", "type", "key", "id", "name", "value", "style", "role", "autoComplete", "inputMode", "pattern", "accept", "rel", "target", "method", "htmlFor", "src", "lang", "dir", "step", "min", "max", "icon", "variant", "tone", "kind", "path", "queryKey", "data-testid"]);
const SKIP_CALL = /^(t|tr|plural|console\.\w+|apiFetch|fetch|navigate|useQuery|useMutation|invalidateQueries|setQueryData|localStorage\.\w+|sessionStorage\.\w+|JSON\.\w+|encodeURIComponent|new URL|URLSearchParams|querySelector|getElementById|addEventListener|removeEventListener|matchMedia|setAttribute|classList\.\w+|Intl\.\w+|toLocaleString|toLocaleDateString|padStart|split|join|replace|startsWith|endsWith|includes|indexOf|test|match|format\w*|download\w*|createObjectURL|append|set|get|has|delete|of)$/;
const prose = (s) => /[A-Za-z]{2,}/.test(s) && (/\s/.test(s.trim()) || /^[A-Z][a-z]+[.!?…]?$/.test(s.trim())) && !/^[a-z_]+(\.[a-z_]+)+$/.test(s) && !/^(\/|https?:|#|\.|data:|image\/|application\/|text\/)/.test(s) && !/^[a-z0-9_-]+$/.test(s);
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => { const p = path.join(d, e.name); return e.isDirectory() ? files(p) : /\.tsx?$/.test(p) && !/\.test\.|\/i18n\//.test(p) ? [p] : []; });
// Interop formats, release notes and attribution stay English; keyword lists are matching data.
const SKIP_FILES = /(fuellyFormat\.ts|changelog\.ts|FuelMap\.tsx|lib\/costs\.ts)$/;
const SKIP_LINES = new Set((process.env.SKIP_LINES ?? "").split(",").filter(Boolean));
let auto = 0; const report = [];
for (const file of roots.flatMap((r) => (fs.statSync(r).isDirectory() ? files(r) : [r]))) {
  if (SKIP_FILES.test(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const callName = (c) => c.expression.getText(sf).replace(/^.*?\b(new URL|console\.\w+)/, "$1").split(".").slice(-1)[0];
  const skipCtx = (n) => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isTypeNode(p)) return true;
      if (ts.isJsxAttribute(p)) return SKIP_ATTR.has(p.name.getText(sf));
      if (ts.isCallExpression(p) && p.arguments.some((a) => a === n || (a.pos <= n.pos && n.end <= a.end))) {
        const name = p.expression.getText(sf);
        if (SKIP_CALL.test(name) || SKIP_CALL.test(callName(p))) return true;
        if (/^(t|tr|plural)$/.test(name)) return true;
        return false;
      }
      if (ts.isPropertyAssignment(p) && p.initializer !== n && !(p.initializer.pos <= n.pos && n.end <= p.initializer.end)) return true;
      if (ts.isElementAccessExpression(p) || ts.isCaseClause(p) || ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText(sf))) return true;
      if (ts.isPropertyAssignment(p) && /^(queryKey|key|className|type|kind|id|icon|to|path|accept|mode)$/.test(p.name.getText(sf))) return true;
      if (ts.isFunctionLike(p) || ts.isSourceFile(p)) return false;
    }
    return false;
  };
  const visit = (n) => {
    const lineOf = (x) => sf.getLineAndCharacterOfPosition(x.getStart()).line + 1;
    const keyword = (x) => ts.isArrayLiteralExpression(x.parent) && x.text === x.text.toLowerCase();
    const fragment = (x) => x.text !== x.text.trim() || SKIP_LINES.has(`${path.basename(file)}:${lineOf(x)}`) || /^:scope/.test(x.text);
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && prose(n.text) && !ts.isJsxAttribute(n.parent) && !skipCtx(n) && !keyword(n) && !fragment(n)) {
      const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
      report.push(`${file}:${line + 1}  ${JSON.stringify(n.text).slice(0, 110)}`);
      edits.push([n.getStart(sf), n.end, `t(${JSON.stringify(n.text)})`]);
    } else if (ts.isTemplateExpression(n) && prose(n.head.text + n.templateSpans.map((s) => s.literal.text).join("")) && !skipCtx(n)) {
      const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
      report.push(`${file}:${line + 1}  TEMPLATE ${n.getText(sf).slice(0, 110)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (write && edits.length) {
    let out = src;
    for (const [s, e, r] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + r + out.slice(e);
    if (!/import \{[^}]*\bt\b[^}]*\} from "[./]*i18n(\/index\.ts)?"/.test(out)) {
      const rel = path.relative(path.dirname(file), "src/i18n/index.ts").replace(/\\/g, "/");
      const imp = `import { t } from "${rel.startsWith(".") ? rel : "./" + rel}";\n`;
      const last = [...out.matchAll(/^import [\s\S]*?;\n/gm)].at(-1);
      out = last ? out.slice(0, last.index + last[0].length) + imp + out.slice(last.index + last[0].length) : imp + out;
    }
    fs.writeFileSync(file, out); auto += edits.length;
  }
}
console.log(report.join("\n")); console.error(`${report.length} found${write ? `, ${auto} wrapped` : ""}`);
