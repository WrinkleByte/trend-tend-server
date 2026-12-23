// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { apiFetch } from "./client";

/** A household's remembered custom service type (the phones offer these when logging service). */
export interface MaintenanceCategory {
  id: string;
  household_id: string;
  name: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export function listMaintenanceCategories(): Promise<MaintenanceCategory[]> {
  return apiFetch("/maintenance-categories");
}
