// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Attachment } from "../../api/types";

/**
 * Where an exported file belongs, named as the phones' export names it
 * (shared/.../export/ExportBundler.kt), so a backup from either restores on
 * the other: an asset's profile photo is "asset", a file in its Library is
 * "asset_document".
 */
export type ExportEntityType = "maintenance_record" | "fuel_log" | "trip_log" | "asset" | "asset_document";

export interface AttachmentExportEntry extends Attachment {
  entity_type: ExportEntityType;
  entity_id: string;
}

/** One entity's files, as listed from the server. */
export interface AttachmentGroup {
  entityType: ExportEntityType;
  entityId: string;
  attachments: Attachment[];
}

/**
 * Every file for the export, each once. A file listed under more than one
 * entity keeps its first listing: groups go in priority order, so pass
 * profile photos before Library files (the server keeps the photo out of the
 * Library list, but an older server might not).
 */
export function collectAttachmentEntries(groups: AttachmentGroup[]): AttachmentExportEntry[] {
  const seen = new Set<string>();
  const entries: AttachmentExportEntry[] = [];
  for (const group of groups) {
    for (const attachment of group.attachments) {
      if (seen.has(attachment.id)) continue;
      seen.add(attachment.id);
      entries.push({ ...attachment, entity_type: group.entityType, entity_id: group.entityId });
    }
  }
  return entries;
}
