// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from "@tanstack/react-query";
import { getServerMeta } from "../api/meta";

/** Optional web pages the server's operator turned on (GET /api/v1/meta's
 * web_features, e.g. WEB_LOCATIONS=true -> "locations"). False until the server
 * answers, and for a server too old to report any. */
export function useWebFeatures(): string[] {
  const { data } = useQuery({ queryKey: ["server-meta"], queryFn: getServerMeta, staleTime: 5 * 60_000 });
  return data?.web_features ?? [];
}

export function useWebFeature(name: string): boolean {
  return useWebFeatures().includes(name);
}
