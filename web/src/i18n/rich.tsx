// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Fragment, type ReactNode } from "react";
import { t } from "./index.ts";

/**
 * A translated sentence with parts that aren't plain text: links, bold words,
 * values. `tr("Already have an account? {link}", { link: <Link .../> })`. The
 * whole sentence is one key, so translators can move the parts around.
 */
export function tr(english: string, parts: Record<string, ReactNode>): ReactNode {
  const text = t(english);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(m[1] in parts ? <Fragment key={at}>{parts[m[1]]}</Fragment> : m[0]);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
