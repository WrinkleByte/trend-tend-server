// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { getAttachment, fetchAttachmentBlob, listAttachments } from "./attachments";
import { listAssets } from "./assets";
import { getCurrentHousehold } from "./households";
import { listMaintenanceCategories, type MaintenanceCategory } from "./maintenanceCategories";
import { listFuelLogs } from "./fuelLogs";
import { listMaintenanceRecords } from "./maintenanceRecords";
import { listMaintenanceSchedules } from "./maintenanceSchedules";
import { listTripLogs } from "./tripLogs";
import type { Asset, Attachment, FuelLog, MaintenanceRecord, MaintenanceSchedule, TripLog } from "./types";
import {
  collectAttachmentEntries,
  type AttachmentExportEntry,
  type AttachmentGroup,
} from "../features/export/attachmentEntries";

export type { AttachmentExportEntry } from "../features/export/attachmentEntries";

export interface ExportBundle {
  exported_at: string;
  assets: Asset[];
  fuel_logs: FuelLog[];
  maintenance_records: MaintenanceRecord[];
  maintenance_schedules: MaintenanceSchedule[];
  trip_logs: TripLog[];
  /** Custom service types, as the phones' own backups carry them. */
  maintenance_categories: MaintenanceCategory[];
  /** The household's units, currency and display defaults, restored for an owner. */
  household_settings: Record<string, unknown>;
  attachments: AttachmentExportEntry[];
}

export async function gatherExportData(): Promise<ExportBundle> {
  const [assets, fuelLogs, maintenanceRecords, maintenanceSchedules, tripLogs, categories, household] =
    await Promise.all([
      listAssets(),
      listFuelLogs(),
      listMaintenanceRecords(),
      listMaintenanceSchedules(),
      listTripLogs(),
      listMaintenanceCategories(),
      getCurrentHousehold(),
    ]);

  // Files are only listable per entity (there's no household-wide
  // endpoint), so this asks once per record, fill-up, trip and asset. Every
  // file the server holds is included, also ones kept off the phones: this
  // backup is often the only copy outside the server.
  const group = (entityType: AttachmentGroup["entityType"], entityId: string, attachments: Attachment[]) => ({
    entityType,
    entityId,
    attachments,
  });
  const list = <T extends { id: string }>(
    rows: T[],
    apiType: Parameters<typeof listAttachments>[0],
    entityType: AttachmentGroup["entityType"],
  ) => Promise.all(rows.map((row) => listAttachments(apiType, row.id).then((atts) => group(entityType, row.id, atts))));

  // Profile photos are a direct link on the asset row, not a listable one.
  const photos = Promise.all(
    assets
      .filter((asset): asset is Asset & { photo_attachment_id: string } => asset.photo_attachment_id !== null)
      .map((asset) => getAttachment(asset.photo_attachment_id).then((att) => group("asset", asset.id, [att]))),
  );

  const [photoGroups, libraryGroups, recordGroups, fuelGroups, tripGroups] = await Promise.all([
    photos,
    list(assets, "asset", "asset_document"),
    list(maintenanceRecords, "record", "maintenance_record"),
    list(fuelLogs, "fuel_log", "fuel_log"),
    list(tripLogs, "trip_log", "trip_log"),
  ]);

  return {
    exported_at: new Date().toISOString(),
    assets,
    fuel_logs: fuelLogs,
    maintenance_records: maintenanceRecords,
    maintenance_schedules: maintenanceSchedules,
    trip_logs: tripLogs,
    maintenance_categories: categories,
    household_settings: household.settings,
    // Photos first, so a photo the Library also lists stays a photo.
    attachments: collectAttachmentEntries([...photoGroups, ...libraryGroups, ...recordGroups, ...fuelGroups, ...tripGroups]),
  };
}

export async function fetchAllAttachmentBlobs(
  attachments: AttachmentExportEntry[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ attachment: AttachmentExportEntry; blob: Blob }[]> {
  const results: { attachment: AttachmentExportEntry; blob: Blob }[] = [];
  for (const attachment of attachments) {
    const blob = await fetchAttachmentBlob(attachment.id);
    results.push({ attachment, blob });
    onProgress?.(results.length, attachments.length);
  }
  return results;
}
