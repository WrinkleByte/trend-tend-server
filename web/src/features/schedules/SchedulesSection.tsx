// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createMaintenanceSchedule,
  deleteMaintenanceSchedule,
  listMaintenanceSchedules,
  updateMaintenanceSchedule,
} from "../../api/maintenanceSchedules";
import type { IntervalType, MaintenanceSchedule } from "../../api/types";
import { storedUnlessUnchanged, usageForDisplay, usageToStored, usesKilometres, type UnitSystem } from "../../lib/units";
import { t } from "../../i18n/index.ts";
import { formatDate } from "../../lib/format";

export function SchedulesSection({ assetId, assetType, units }: { assetId: string; assetType: string; units: UnitSystem }) {
  // A distance interval is stored in miles (hours for equipment) and typed in the asset's units.
  const usageUnit = assetType === "equipment" ? "hours" : usesKilometres(units) ? "km" : "miles";
  const usageStored = (value: number) => usageToStored(value, assetType, units);
  // Valuables have no usage metric (no mileage or hours) -- their
  // schedules are always time-based, with no "Repeats" choice to make.
  const supportsUsageInterval = assetType !== "valuable";
  const queryClient = useQueryClient();
  const { data: schedules, isLoading } = useQuery({
    queryKey: ["maintenance-schedules", assetId],
    queryFn: () => listMaintenanceSchedules(assetId),
  });

  const [name, setName] = useState("");
  const [intervalType, setIntervalType] = useState<IntervalType>("time");
  const [intervalDays, setIntervalDays] = useState("90");
  // 3,000 miles, or a round 5,000 km.
  const [intervalUsageAmount, setIntervalUsageAmount] = useState(() => (assetType !== "equipment" && usesKilometres(units) ? "5000" : "3000"));
  const [editUsageStart, setEditUsageStart] = useState<{ shown: string; stored: number | null }>({ shown: "", stored: null });

  // Edit-in-place state (Vikunja #111) -- only one row editable at a time,
  // mirrors FuelLogsSection.tsx's identical pattern. interval_type itself
  // isn't editable (MaintenanceScheduleUpdate has no such field -- changing
  // time-based vs. usage-based vs. both is a different-enough schedule that
  // it's created fresh instead), so the edit form keeps the original
  // schedule's interval_type and only shows the day/usage fields it implies.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editIntervalType, setEditIntervalType] = useState<IntervalType>("time");
  const [editIntervalDays, setEditIntervalDays] = useState("");
  const [editIntervalUsageAmount, setEditIntervalUsageAmount] = useState("");
  const [editActive, setEditActive] = useState(true);

  function startEdit(schedule: MaintenanceSchedule) {
    setEditingId(schedule.id);
    setEditName(schedule.name);
    setEditIntervalType(schedule.interval_type);
    setEditIntervalDays(schedule.interval_days != null ? String(schedule.interval_days) : "");
    const shown = schedule.interval_usage_amount != null ? String(usageForDisplay(schedule.interval_usage_amount, assetType, units)) : "";
    setEditUsageStart({ shown, stored: schedule.interval_usage_amount });
    setEditIntervalUsageAmount(
      shown,
    );
    setEditActive(schedule.active);
  }

  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      updateMaintenanceSchedule(id, {
        name: editName,
        interval_days: editIntervalType !== "usage" ? Number(editIntervalDays) : null,
        interval_usage_amount:
          editIntervalType !== "time"
            ? storedUnlessUnchanged(editIntervalUsageAmount, editUsageStart.shown, editUsageStart.stored, usageStored)
            : null,
        active: editActive,
      }),
    onSuccess: () => {
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["maintenance-schedules", assetId] });
    },
  });

  function handleEditSubmit(event: FormEvent, id: string) {
    event.preventDefault();
    if (editName.trim()) updateMutation.mutate(id);
  }

  const createMutation = useMutation({
    mutationFn: () =>
      createMaintenanceSchedule({
        asset_id: assetId,
        name,
        interval_type: intervalType,
        interval_days: intervalType !== "usage" ? Number(intervalDays) : null,
        interval_usage_amount: intervalType !== "time" ? usageStored(Number(intervalUsageAmount)) : null,
        // "current_mileage" is the only usage field the recurrence engine
        // currently reads (see backend/app/api/v1/maintenance_schedules.py).
        usage_field: intervalType !== "time" ? "current_mileage" : null,
        anchor_date: new Date().toISOString().slice(0, 10),
      }),
    onSuccess: () => {
      setName("");
      queryClient.invalidateQueries({ queryKey: ["maintenance-schedules", assetId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteMaintenanceSchedule(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["maintenance-schedules", assetId] }),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) createMutation.mutate();
  }

  return (
    <section>
      <h2>{t("Reminders")}</h2>
      <form className="inline-form" onSubmit={handleSubmit}>
        <input placeholder={t("e.g. Oil change")} value={name} onChange={(e) => setName(e.target.value)} />
        {supportsUsageInterval && (
          <select value={intervalType} onChange={(e) => setIntervalType(e.target.value as IntervalType)}>
            <option value="time">{t("Time-based")}</option>
            <option value="usage">{assetType === "equipment" ? t("Usage-based (hours)") : t("Usage-based ({unit})", { unit: usageUnit })}</option>
            <option value="both">{t("Both")}</option>
          </select>
        )}
        {intervalType !== "usage" && (
          <input
            type="number"
            value={intervalDays}
            onChange={(e) => setIntervalDays(e.target.value)}
            title={t("Repeat every N days")}
          />
        )}
        {intervalType !== "time" && (
          <input
            type="number"
            value={intervalUsageAmount}
            onChange={(e) => setIntervalUsageAmount(e.target.value)}
            title={t("Repeat every N {unit}", { unit: usageUnit })}
          />
        )}
        <button type="submit" disabled={createMutation.isPending}>
          {t("Add reminder")}
        </button>
      </form>

      {isLoading && <p>{t("Loading…")}</p>}
      <ul className="schedule-list">
        {schedules?.map((schedule) =>
          editingId === schedule.id ? (
            <li key={schedule.id}>
              <form className="inline-form" onSubmit={(e) => handleEditSubmit(e, schedule.id)}>
                <input placeholder={t("e.g. Oil change")} value={editName} onChange={(e) => setEditName(e.target.value)} />
                {editIntervalType !== "usage" && (
                  <input
                    type="number"
                    value={editIntervalDays}
                    onChange={(e) => setEditIntervalDays(e.target.value)}
                    title={t("Repeat every N days")}
                  />
                )}
                {editIntervalType !== "time" && (
                  <input
                    type="number"
                    value={editIntervalUsageAmount}
                    onChange={(e) => setEditIntervalUsageAmount(e.target.value)}
                    title={t("Repeat every N {unit}", { unit: usageUnit })}
                  />
                )}
                <label className="check-label">
                  <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} />
                  {t("Active")}
                </label>
                <button type="submit" disabled={updateMutation.isPending}>
                  {t("Save")}
                </button>
                <button type="button" className="secondary" onClick={() => setEditingId(null)}>
                  {t("Cancel")}
                </button>
              </form>
            </li>
          ) : (
            <li key={schedule.id} className={schedule.is_overdue ? "overdue" : ""}>
              <span>{schedule.name}</span>
              <span>{schedule.next_due_date ? t("Due {date}", { date: formatDate(schedule.next_due_date) }) : t("No due date yet")}</span>
              {schedule.is_overdue && <span className="badge">{t("Overdue")}</span>}
              <button type="button" onClick={() => startEdit(schedule)}>
                {t("Edit")}
              </button>
              <button type="button" className="danger" onClick={() => deleteMutation.mutate(schedule.id)}>
                {t("Delete")}
              </button>
            </li>
          ),
        )}
      </ul>
      {schedules?.length === 0 && <p>{t("No reminders set.")}</p>}
    </section>
  );
}
