// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { listAssets } from "../../api/assets";
import { listFuelLogs } from "../../api/fuelLogs";
import { getCurrentHousehold } from "../../api/households";
import { listMaintenanceRecords } from "../../api/maintenanceRecords";
import { listMaintenanceSchedules } from "../../api/maintenanceSchedules";
import type { Asset } from "../../api/types";
import { EmptyState } from "../../components/ui/EmptyState";
import { Icon } from "../../components/ui/Icon";
import { PageHeader } from "../../components/ui/PageHeader";
import { formatDate, formatMoney } from "../../lib/format";
import { effectiveUnitSystem, usageForDisplay, usageLabel } from "../../lib/units";
import { computeAlerts, displayCategory, type ScheduleAlert } from "../schedules/maintenanceAlerts";
import { plural, t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";

function dueText(alert: ScheduleAlert, asset: Asset, household: unknown): string {
  const units = effectiveUnitSystem(asset.vehicle_details?.unit_system_override, household);
  const parts: string[] = [];
  if (alert.daysUntilDue != null) {
    const d = alert.daysUntilDue;
    parts.push(
      d < 0
        ? plural(-d, "{n} day overdue", "{n} days overdue")
        : d === 0
          ? t("Due today")
          : plural(d, "Due in {n} day", "Due in {n} days"),
    );
  }
  if (alert.usageUntilDue != null) {
    // Stored in miles (hours for equipment); shown in the asset's units.
    const u = usageForDisplay(alert.usageUntilDue, asset.asset_type, units);
    const label = usageLabel(asset.asset_type, units);
    parts.push(u < 0 ? t("{n} {unit} overdue", { n: -u, unit: label }) : t("Due in {n} {unit}", { n: u, unit: label }));
  }
  return parts.join(" · ");
}

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toLocaleDateString("en-CA");
}

/** The landing page: what needs attention across the whole household, so
 * nobody has to open each asset in turn to find out. Read-only; every row
 * links to the place where the work is done. */
export function HomePage() {
  const { data: household } = useQuery({ queryKey: ["household"], queryFn: getCurrentHousehold });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => listAssets() });
  const { data: schedules } = useQuery({ queryKey: ["maintenance-schedules"], queryFn: () => listMaintenanceSchedules() });
  const { data: records } = useQuery({ queryKey: ["maintenance-records"], queryFn: () => listMaintenanceRecords() });
  const { data: fuelLogs } = useQuery({ queryKey: ["fuel-logs"], queryFn: () => listFuelLogs() });

  if (!assets || !schedules || !records || !fuelLogs) return <p>{t("Loading…")}</p>;

  const active = assets.filter((a) => a.status === "active");
  const byId = new Map<string, Asset>(assets.map((a) => [a.id, a]));

  const due = active
    .flatMap((asset) =>
      computeAlerts(
        schedules.filter((s) => s.asset_id === asset.id),
        asset.vehicle_details?.current_mileage ?? null,
      ).map((alert) => ({ asset, alert })),
    )
    .sort((a, b) => {
      if (a.alert.severity !== b.alert.severity) return a.alert.severity === "overdue" ? -1 : 1;
      return (a.alert.daysUntilDue ?? 9999) - (b.alert.daysUntilDue ?? 9999);
    });
  const dueIds = new Set(due.map((d) => d.alert.schedule.id));

  const comingUp = schedules
    .filter((s) => s.active && s.dismissed_at == null && s.next_due_date && !dueIds.has(s.id))
    .filter((s) => byId.get(s.asset_id)?.status === "active")
    .sort((a, b) => a.next_due_date!.localeCompare(b.next_due_date!))
    .slice(0, 5);

  const yearAgo = isoDaysAgo(365);
  const serviceSpend = records.filter((r) => r.performed_at >= yearAgo).reduce((sum, r) => sum + Number(r.cost ?? 0), 0);
  const fuelSpend = fuelLogs.filter((f) => f.performed_at >= yearAgo).reduce((sum, f) => sum + Number(f.total_cost ?? 0), 0);

  const recent = [
    ...records.map((r) => ({
      id: r.id,
      assetId: r.asset_id,
      date: r.performed_at,
      label: r.description || displayCategory(r.category, r.custom_category),
      cost: r.cost,
      tab: "service",
    })),
    ...fuelLogs.map((f) => ({
      id: f.id,
      assetId: f.asset_id,
      date: f.performed_at,
      label: t("Fuel"),
      cost: f.total_cost,
      tab: "fuel",
    })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);

  const overdueCount = due.filter((d) => d.alert.severity === "overdue").length;

  if (assets.length === 0) {
    return (
      <div>
        <PageHeader title={household ? household.name : t("Home")} />
        <EmptyState title={t("Nothing here yet")}>
          {tr("Add your first vehicle, piece of equipment or property on the {assets} page, or bring records in from another app under {import}.", {
            assets: <Link to="/inventory">{t("Assets")}</Link>,
            import: <Link to="/data/import">{t("Import & export")}</Link>,
          })}
        </EmptyState>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title={household ? household.name : t("Home")} subtitle={t("What needs attention across your household.")} />

      <div className="stat-row">
        <Link to="/inventory" className="stat-tile">
          <span className="stat-label">{t("Active assets")}</span>
          <span className="stat-value">{active.length}</span>
        </Link>
        <div className={`stat-tile${overdueCount ? " stat-tile-alert" : ""}`}>
          <span className="stat-label">{t("Due or overdue")}</span>
          <span className="stat-value">{due.length}</span>
        </div>
        <div className="stat-tile">
          <span className="stat-label">{t("Service · 12 months")}</span>
          <span className="stat-value">{formatMoney(serviceSpend)}</span>
        </div>
        <div className="stat-tile">
          <span className="stat-label">{t("Fuel · 12 months")}</span>
          <span className="stat-value">{formatMoney(fuelSpend)}</span>
        </div>
      </div>

      <div className="home-grid">
        <section className="panel">
          <h2>{t("Needs attention")}</h2>
          {due.length === 0 ? (
            <p className="quiet-line">
              <Icon name="check" size={18} />  {t("Nothing is due right now.")}
            </p>
          ) : (
            <ul className="row-list">
              {due.map(({ asset, alert }) => (
                <li key={alert.schedule.id}>
                  <Link to={`/assets/${asset.id}`} className="row-link">
                    <span className={`row-dot row-dot-${alert.severity}`} aria-hidden="true" />
                    <span className="row-main">
                      <strong>{alert.schedule.name}</strong>
                      <span>{asset.name}</span>
                    </span>
                    <span className={`row-meta row-meta-${alert.severity}`}>{dueText(alert, asset, household?.settings?.unit_system)}</span>
                    <Icon name="chevron" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {comingUp.length > 0 && (
            <>
              <h3 className="panel-subheading">{t("Coming up")}</h3>
              <ul className="row-list">
                {comingUp.map((s) => (
                  <li key={s.id}>
                    <Link to={`/assets/${s.asset_id}/reminders`} className="row-link">
                      <span className="row-dot" aria-hidden="true" />
                      <span className="row-main">
                        <strong>{s.name}</strong>
                        <span>{byId.get(s.asset_id)?.name}</span>
                      </span>
                      <span className="row-meta">{formatDate(s.next_due_date)}</span>
                      <Icon name="chevron" size={16} />
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="panel">
          <h2>{t("Recent activity")}</h2>
          {recent.length === 0 ? (
            <p className="quiet-line">{t("No service or fuel has been logged yet.")}</p>
          ) : (
            <ul className="row-list">
              {recent.map((item) => (
                <li key={item.id}>
                  <Link to={`/assets/${item.assetId}/${item.tab}`} className="row-link">
                    <span className="row-main">
                      <strong>{item.label}</strong>
                      <span>
                        {byId.get(item.assetId)?.name} · {formatDate(item.date)}
                      </span>
                    </span>
                    {item.cost != null && <span className="row-meta">{formatMoney(item.cost)}</span>}
                    <Icon name="chevron" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
