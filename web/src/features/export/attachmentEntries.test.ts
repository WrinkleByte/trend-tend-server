// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Attachment } from "../../api/types";
import { collectAttachmentEntries } from "./attachmentEntries.ts";

const file = (id: string): Attachment => ({ id, original_filename: `${id}.pdf` }) as Attachment;

test("every entity's files are exported, Library files as asset_document", () => {
  const entries = collectAttachmentEntries([
    { entityType: "asset", entityId: "truck", attachments: [file("photo")] },
    { entityType: "asset_document", entityId: "truck", attachments: [file("manual"), file("warranty")] },
    { entityType: "maintenance_record", entityId: "oil", attachments: [file("receipt")] },
    { entityType: "fuel_log", entityId: "fill", attachments: [file("pump")] },
    { entityType: "trip_log", entityId: "trip", attachments: [file("odo")] },
  ]);
  assert.deepEqual(
    entries.map((e) => [e.id, e.entity_type, e.entity_id]),
    [
      ["photo", "asset", "truck"],
      ["manual", "asset_document", "truck"],
      ["warranty", "asset_document", "truck"],
      ["receipt", "maintenance_record", "oil"],
      ["pump", "fuel_log", "fill"],
      ["odo", "trip_log", "trip"],
    ],
  );
});

test("a file listed twice is exported once, as its first listing", () => {
  const entries = collectAttachmentEntries([
    { entityType: "asset", entityId: "truck", attachments: [file("photo")] },
    { entityType: "asset_document", entityId: "truck", attachments: [file("photo"), file("manual")] },
  ]);
  assert.deepEqual(entries.map((e) => [e.id, e.entity_type]), [["photo", "asset"], ["manual", "asset_document"]]);
});

test("no files, no entries", () => {
  assert.deepEqual(collectAttachmentEntries([]), []);
  assert.deepEqual(collectAttachmentEntries([{ entityType: "asset_document", entityId: "a", attachments: [] }]), []);
});
