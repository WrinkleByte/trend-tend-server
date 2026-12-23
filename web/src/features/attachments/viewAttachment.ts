import { locale, plural, t } from "../../i18n/index.ts";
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

/** A short type label for a file row: "PDF", "JPEG", or the file's own extension. */
export function fileKind(contentType: string | null | undefined, originalFilename: string | null | undefined): string {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  const known: Record<string, string> = {
    "application/pdf": "PDF",
    "image/jpeg": "JPEG",
    "image/png": "PNG",
    "image/gif": "GIF",
    "image/webp": "WebP",
    "image/heic": "HEIC",
    "image/heif": "HEIF",
  };
  if (known[type]) return known[type];
  const dot = (originalFilename ?? "").lastIndexOf(".");
  const ext = dot > 0 ? (originalFilename ?? "").slice(dot + 1).trim() : "";
  return ext && ext.length <= 5 ? ext.toUpperCase() : t("File");
}

/** A file size the way people read it: "812 bytes", "270 KB", "4.2 MB". */
export function fileSize(bytes: number | null | undefined): string {
  const b = Math.max(0, bytes ?? 0);
  if (b < 1024) return plural(b, "{n} byte", "{n} bytes");
  if (b < 1024 * 1024) return t("{n} KB", { n: Math.round(b / 1024) });
  const mb = (b / (1024 * 1024)).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return t("{n} MB", { n: mb });
}

/**
 * Above this, the app asks before sending a file to phones (owner, 2026-12-18). Phone
 * photos run 5-12 MB and most owner's manuals under 15 MB, so 20 MB catches the big
 * service manuals without nagging about everyday files; Apple Mail switches to Mail
 * Drop at the same size.
 */
export const LARGE_FILE_BYTES = 20 * 1024 * 1024;

/** The server takes files up to this size (MAX_ATTACHMENT_BYTES in the API). */
export const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;

export function isLargeFile(bytes: number | null | undefined): boolean {
  return (bytes ?? 0) > LARGE_FILE_BYTES;
}

export type LibraryKind = "all" | "pdf" | "photo";
export type LibrarySort = "newest" | "name" | "largest";

interface LibraryFile {
  original_filename: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
}

/** A Library's files narrowed by a search and a kind, in the chosen order. */
export function browseLibrary<T extends LibraryFile>(
  files: readonly T[],
  { query = "", kind = "all", sort = "newest" }: { query?: string; kind?: LibraryKind; sort?: LibrarySort } = {},
): T[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = files.filter((file) => {
    const type = (file.content_type ?? "").toLowerCase();
    if (kind === "pdf" && !type.startsWith("application/pdf")) return false;
    if (kind === "photo" && !type.startsWith("image/")) return false;
    const name = (file.original_filename ?? "").toLocaleLowerCase();
    return words.every((word) => name.includes(word));
  });
  const byName = (a: T, b: T) =>
    (a.original_filename ?? "").localeCompare(b.original_filename ?? "", undefined, { numeric: true, sensitivity: "base" });
  return shown.sort((a, b) => {
    if (sort === "name") return byName(a, b);
    if (sort === "largest") return b.size_bytes - a.size_bytes || byName(a, b);
    return b.created_at.localeCompare(a.created_at) || byName(a, b);
  });
}

/** "3 files · 41.2 MB" */
export function librarySummary(files: readonly { size_bytes: number }[]): string {
  const total = files.reduce((sum, file) => sum + Math.max(0, file.size_bytes ?? 0), 0);
  return `${files.length} ${files.length === 1 ? "file" : "files"} · ${fileSize(total)}`;
}
