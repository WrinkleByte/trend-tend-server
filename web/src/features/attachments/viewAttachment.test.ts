// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LARGE_FILE_BYTES,
  browseLibrary,
  downloadName,
  fileKind,
  fileSize,
  isLargeFile,
  librarySummary,
  viewableType,
} from "./viewAttachment.ts";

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

const files = [
  { original_filename: "Owner's manual.pdf", content_type: "application/pdf", size_bytes: 8_000_000, created_at: "2026-12-01T00:00:00Z" },
  { original_filename: "Service manual 2.pdf", content_type: "application/pdf", size_bytes: 90_000_000, created_at: "2026-12-10T00:00:00Z" },
  { original_filename: "Service manual 10.pdf", content_type: "application/pdf", size_bytes: 40_000_000, created_at: "2026-12-05T00:00:00Z" },
  { original_filename: "Tire receipt.jpg", content_type: "image/jpeg", size_bytes: 3_000_000, created_at: "2026-12-12T00:00:00Z" },
];

test("files over 20 MB count as large; everyday photos and manuals don't", () => {
  assert.equal(LARGE_FILE_BYTES, 20 * 1024 * 1024);
  assert.equal(isLargeFile(12 * 1024 * 1024), false);
  assert.equal(isLargeFile(LARGE_FILE_BYTES), false);
  assert.equal(isLargeFile(LARGE_FILE_BYTES + 1), true);
  assert.equal(isLargeFile(undefined), false);
});

test("a Library lists newest first by default", () => {
  assert.deepEqual(
    browseLibrary(files).map((f) => f.original_filename),
    ["Tire receipt.jpg", "Service manual 2.pdf", "Service manual 10.pdf", "Owner's manual.pdf"],
  );
});

test("sorting by name puts 2 before 10, and by size largest first", () => {
  assert.deepEqual(
    browseLibrary(files, { sort: "name" }).map((f) => f.original_filename),
    ["Owner's manual.pdf", "Service manual 2.pdf", "Service manual 10.pdf", "Tire receipt.jpg"],
  );
  assert.deepEqual(
    browseLibrary(files, { sort: "largest" }).map((f) => f.size_bytes),
    [90_000_000, 40_000_000, 8_000_000, 3_000_000],
  );
});

test("search matches every word of the name, ignoring case; kind narrows to PDFs or photos", () => {
  assert.deepEqual(
    browseLibrary(files, { query: "SERVICE 10" }).map((f) => f.original_filename),
    ["Service manual 10.pdf"],
  );
  assert.deepEqual(browseLibrary(files, { kind: "photo" }).map((f) => f.original_filename), ["Tire receipt.jpg"]);
  assert.equal(browseLibrary(files, { kind: "pdf" }).length, 3);
  assert.equal(files[0].original_filename, "Owner's manual.pdf", "the list it was given is left as it was");
});

test("a Library's summary counts its files and their size", () => {
  assert.equal(librarySummary([]), "0 files · 0 bytes");
  assert.equal(librarySummary([{ size_bytes: 1024 }]), "1 file · 1 KB");
  assert.equal(librarySummary(files), "4 files · 134.5 MB");
});
