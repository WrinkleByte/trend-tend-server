// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCurrentHousehold } from "../../api/households";
import { effectiveUnitSystem, preferredEconomyUnit, subscribeEconomyUnit, type UnitSystem } from "../../lib/units";

/**
 * The units to show an asset in: its own setting, else the household's.
 * Also re-renders when this browser's economy unit changes, so every number
 * on the page moves to it together.
 */
export function useUnitSystem(asset?: { vehicle_details?: { unit_system_override?: string | null } | null } | null): UnitSystem {
  const { data: household } = useQuery({ queryKey: ["household"], queryFn: getCurrentHousehold });
  useSyncExternalStore(subscribeEconomyUnit, preferredEconomyUnit, () => null);
  return effectiveUnitSystem(asset?.vehicle_details?.unit_system_override, household?.settings?.unit_system);
}
