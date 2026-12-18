// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * How the web app opens an attachment someone taps.
 *
 * The API serves every non-image attachment as an opaque download
 * (application/octet-stream, nosniff; see _blob_response in
 * backend/app/api/v1/attachments.py) so an uploaded file can never run as
 * script on our origin. Opening that blob as-is gave the browser an untyped,
 * unnamed file: Safari saved a Library PDF as ".dms" (owner, 2026-12-18).
 *
 * So the web app types the blob itself, from the attachment's recorded
 * content type, but only for formats the browser shows in its own sandboxed
 * viewer: images and PDF. Never HTML or SVG, which would be a document on our
 * origin. Everything else downloads under its real filename.
 */

const VIEWABLE_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/** The type to view an attachment as in a new tab, or null to download it instead. */
export function viewableType(contentType: string | null | undefined): string | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return VIEWABLE_TYPES.has(type) ? type : null;
}

/** A download name that keeps the file's own extension, never empty. */
export function downloadName(originalFilename: string | null | undefined): string {
  const name = (originalFilename ?? "").replace(/[/\\]/g, "_").trim();
  return name || "attachment";
}
