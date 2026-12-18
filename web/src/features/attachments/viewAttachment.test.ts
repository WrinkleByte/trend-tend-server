// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadName, fileKind, fileSize, viewableType } from "./viewAttachment.ts";

test("a PDF opens in the browser's viewer, typed as a PDF", () => {
  assert.equal(viewableType("application/pdf"), "application/pdf");
  assert.equal(viewableType("Application/PDF; charset=binary"), "application/pdf");
});

test("photos open as themselves", () => {
  assert.equal(viewableType("image/jpeg"), "image/jpeg");
  assert.equal(viewableType("image/heic"), "image/heic");
});

test("HTML, SVG and unknown types download instead of opening", () => {
  assert.equal(viewableType("text/html"), null);
  assert.equal(viewableType("image/svg+xml"), null);
  assert.equal(viewableType("application/octet-stream"), null);
  assert.equal(viewableType(""), null);
  assert.equal(viewableType(undefined), null);
});

test("a download keeps its own name", () => {
  assert.equal(downloadName("DODGE RAM PICKUP 1992-2005.pdf"), "DODGE RAM PICKUP 1992-2005.pdf");
  assert.equal(downloadName("../../etc/passwd"), ".._.._etc_passwd");
  assert.equal(downloadName(""), "attachment");
});

test("a file row names its type", () => {
  assert.equal(fileKind("application/pdf", "manual.pdf"), "PDF");
  assert.equal(fileKind("image/heic", "IMG_1.HEIC"), "HEIC");
  assert.equal(fileKind("application/octet-stream", "wiring.dwg"), "DWG");
  assert.equal(fileKind("", "no-extension"), "File");
});

test("a file row shows its size the way people read it", () => {
  assert.equal(fileSize(812), "812 bytes");
  assert.equal(fileSize(276513), "270 KB");
  assert.equal(fileSize(4.2 * 1024 * 1024), "4.2 MB");
});
