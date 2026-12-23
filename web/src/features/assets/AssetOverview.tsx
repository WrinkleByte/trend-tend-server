// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { listFuelLogs } from "../../api/fuelLogs";
import { listMaintenanceRecords } from "../../api/maintenanceRecords";
import type { Asset } from "../../api/types";
import { formatDate, formatMoney } from "../../lib/format";
import { useAssetCosts } from "./useAssetCosts";
import { distanceLabel, readingForDisplay } from "../../lib/units";
import { useUnitSystem } from "../units/useUnitSystem";
import { locale, plural, t } from "../../i18n/index.ts";

/** The numbers at the top of an asset's Overview tab. Shares its queries
 * with the Service and Fuel tabs (same query keys), so switching tabs
 * doesn't refetch. */
export function AssetOverview({ asset }: { asset: Asset }) {
  const { data: records } = useQuery({
    queryKey: ["maintenance-records", asset.id],
    queryFn: () => listMaintenanceRecords(asset.id),
  });
  const isVehicle = asset.asset_type === "vehicle";
  const { data: fuelLogs } = useQuery({
    queryKey: ["fuel-logs", asset.id],
    queryFn: () => listFuelLogs(asset.id),
    enabled: isVehicle,
  });

  const serviceTotal = (records ?? []).reduce((sum, r) => sum + Number(r.cost ?? 0), 0);
  const fuelTotal = (fuelLogs ?? []).reduce((sum, f) => sum + Number(f.total_cost ?? 0), 0);
  const lastService = (records ?? []).map((r) => r.performed_at).sort().at(-1);
  const mileage = asset.vehicle_details?.current_mileage;
  const units = useUnitSystem(asset);
  const { ownership } = useAssetCosts(asset);

  return (
    <div className="stat-row">
      {isVehicle && mileage != null && (
        <div className="stat-tile">
          <span className="stat-label">{t("Odometer")}</span>
          <span className="stat-value">
            {readingForDisplay(mileage, units).toLocaleString(locale())} <small>{distanceLabel(units)}</small>
          </span>
        </div>
      )}
      <div className="stat-tile">
        <span className="stat-label">{t("Service cost")}</span>
        <span className="stat-value">{formatMoney(serviceTotal)}</span>
        <span className="stat-note">
          {lastService
            ? plural(records?.length ?? 0, "{n} record · last {date}", "{n} records · last {date}", { date: formatDate(lastService) })
            : plural(records?.length ?? 0, "{n} record", "{n} records")}
        </span>
      </div>
      {isVehicle && (
        <div className="stat-tile">
          <span className="stat-label">{t("Fuel cost")}</span>
          <span className="stat-value">{formatMoney(fuelTotal)}</span>
          <span className="stat-note">
            {plural(fuelLogs?.length ?? 0, "{n} fill-up", "{n} fill-ups")}
          </span>
        </div>
      )}
      {/* The bottom line, as on the apps' Cost Trends row; the breakdown is on the Costs tab. */}
      <Link className="stat-tile" to={`/assets/${asset.id}/costs`} data-testid="overview-cost-of-ownership">
        <span className="stat-label">{ownership.saleKnown ? t("Net cost of ownership") : t("Cost of ownership")}</span>
        <span className="stat-value">{formatMoney(ownership.netCost)}</span>
        <span className="stat-note">
          {ownership.perYear != null
            ? t("{amount} per year owned", { amount: formatMoney(ownership.perYear) })
            : ownership.purchaseKnown
              ? asset.purchase_date
                ? t("Bought for {amount} · {date}", { amount: formatMoney(ownership.purchase), date: formatDate(asset.purchase_date) })
                : t("Bought for {amount}", { amount: formatMoney(ownership.purchase) })
              : t("No purchase price entered")}
        </span>
      </Link>
    </div>
  );
}
