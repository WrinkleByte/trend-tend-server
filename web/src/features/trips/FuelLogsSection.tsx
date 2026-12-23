// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFuelLog, deleteFuelLog, listFuelLogs, updateFuelLog } from "../../api/fuelLogs";
import { uploadPendingAttachments } from "../../api/attachments";
import type { Asset, FuelLog } from "../../api/types";
import { AttachmentsSection } from "../attachments/AttachmentsSection";
import { PendingAttachmentPicker } from "../attachments/PendingAttachmentPicker";
import { GridField } from "../../components/GridField";
import { WHOLE_NUMBER_INPUT } from "../../components/wholeNumberInput";
import { formatDate, formatMoney } from "../../lib/format";
import { fuelReadingIsHours, fuelReadingLabel, fuelTracksEconomy } from "./fuelReading";
import {
  distanceLabel,
  distanceToMiles,
  economyLabelFor,
  economyToMpg,
  economyUnit,
  economyUnitLabel,
  economyInUnit,
  fieldValue,
  pricePerVolumeForDisplay,
  pricePerVolumeToPerGallon,
  readingForDisplay,
  storedUnlessUnchanged,
  volumeForDisplay,
  volumeLabel,
  volumeName,
  volumeToGallons,
} from "../../lib/units";
import { useUnitSystem } from "../units/useUnitSystem";
import { afterSave, fuelTrends, type FillUpSaved } from "../../lib/fuelTrend";
import { FillUpSavedDialog, TrendChip } from "./FuelTrend";
import { locale, t } from "../../i18n/index.ts";

// Keeps the quick-add inline form to the fields people actually fill in at
// the pump -- octane/cetane/gas_brand/location/additive/mpg/cost_per_gallon
// all exist on the backend schema and sync down from mobile, but stay out
// of the quick-add form's scope (same choice MaintenanceRecordsSection's
// add form makes). The edit form below is different: it exposes every
// field FuelLogUpdate tracks (Vikunja #111), since editing an existing
// entry is exactly where those mobile-only fields need a web entry point.
//
// Equipment shows here too: its reading is the hour meter unless the equipment is set to
// record an odometer (fuelReading.ts), and an hour reading gets no MPG field.
export function FuelLogsSection({ asset }: { asset: Asset }) {
  const assetId = asset.id;
  const readingLabel = fuelReadingLabel(asset);
  const readingIsHours = fuelReadingIsHours(asset);
  const tracksEconomy = fuelTracksEconomy(asset);
  const queryClient = useQueryClient();
  const { data: logs, isLoading } = useQuery({
    queryKey: ["fuel-logs", assetId],
    queryFn: () => listFuelLogs(assetId),
  });
  // Each fill-up's economy and its change from the one before (#210), in the
  // asset's (else the household's) units, as the chart above shows them.
  const units = useUnitSystem(asset);
  // Readings are stored in miles (or hours); shown and typed in the asset's units.
  const readingShown = (miles: number) => (readingIsHours ? miles : readingForDisplay(miles, units));
  const readingStored = (value: number) => (readingIsHours ? Math.round(value) : distanceToMiles(value, units));
  const readingPlaceholder = readingIsHours ? readingLabel : `${readingLabel} (${distanceLabel(units)})`;
  const volume = volumeName(units);
  const perVolume = volumeLabel(units) === "L" ? t("Cost per litre") : t("Cost per gallon");
  const trends = tracksEconomy && logs ? fuelTrends(logs, units) : null;
  // After adding a fill-up, its economy and trend until OK (#210).
  const [savedFillUp, setSavedFillUp] = useState<FillUpSaved | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [performedAt, setPerformedAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [odometerReading, setOdometerReading] = useState("");
  // One row per pump swipe. High fuel prices routinely push a single fill-up
  // past the pump's per-transaction cash limit, so the driver swipes two or
  // three times at the same pump -- that is still ONE fill-up, and recording
  // it as several would break the full-to-full interval MPG depends on.
  // Rows are summed into the single fuel log that gets saved; the individual
  // swipes are an input aid, not stored.
  const [swipes, setSwipes] = useState<{ gallons: string; cost: string }[]>([{ gallons: "", cost: "" }]);
  const [isFillUp, setIsFillUp] = useState(true);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  // Edit-in-place state (Vikunja #111) -- only one row editable at a time.
  // Exposes every field FuelLogUpdate tracks, not just the quick-add form's
  // subset -- see this file's top comment.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPerformedAt, setEditPerformedAt] = useState("");
  const [editOdometerReading, setEditOdometerReading] = useState("");
  const [editGallons, setEditGallons] = useState("");
  const [editCostPerGallon, setEditCostPerGallon] = useState("");
  const [editTotalCost, setEditTotalCost] = useState("");
  const [editIsFillUp, setEditIsFillUp] = useState(true);
  const [editMpg, setEditMpg] = useState("");
  const [editOctane, setEditOctane] = useState("");
  const [editCetane, setEditCetane] = useState("");
  const [editGasBrand, setEditGasBrand] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editAdditive, setEditAdditive] = useState("");
  const [editNotes, setEditNotes] = useState("");
  // What the converted fields showed when editing began, and the stored values
  // behind them: saved back unchanged unless their text was edited.
  const [editStart, setEditStart] = useState<{ log: FuelLog; odometer: string; gallons: string; price: string; mpg: string } | null>(null);

  function startEdit(log: FuelLog) {
    setEditingId(log.id);
    setEditPerformedAt(log.performed_at.slice(0, 10));
    const odometer = log.odometer_reading != null ? String(readingShown(log.odometer_reading)) : "";
    const gallons = log.gallons != null ? fieldValue(volumeForDisplay(Number(log.gallons), units), 3) : "";
    const price = log.cost_per_gallon != null ? fieldValue(pricePerVolumeForDisplay(Number(log.cost_per_gallon), units), 3) : "";
    const mpg = log.mpg != null ? fieldValue(economyInUnit(Number(log.mpg), economyUnit(units)), 2) : "";
    setEditStart({ log, odometer, gallons, price, mpg });
    setEditOdometerReading(odometer);
    setEditGallons(gallons);
    setEditCostPerGallon(price);
    setEditTotalCost(log.total_cost ?? "");
    setEditIsFillUp(log.is_fill_up);
    setEditMpg(mpg);
    setEditOctane(log.octane != null ? String(log.octane) : "");
    setEditCetane(log.cetane != null ? String(log.cetane) : "");
    setEditGasBrand(log.gas_brand ?? "");
    setEditLocation(log.location ?? "");
    setEditAdditive(log.additive ?? "");
    setEditNotes(log.notes ?? "");
  }

  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      updateFuelLog(id, {
        performed_at: editPerformedAt,
        odometer_reading: storedUnlessUnchanged(editOdometerReading, editStart?.odometer ?? "", editStart?.log.odometer_reading ?? null, readingStored),
        gallons: storedUnlessUnchanged(editGallons, editStart?.gallons ?? "", editStart?.log.gallons ?? null, (v) =>
          fieldValue(volumeToGallons(v, units), 3),
        ),
        cost_per_gallon: storedUnlessUnchanged(editCostPerGallon, editStart?.price ?? "", editStart?.log.cost_per_gallon ?? null, (v) =>
          fieldValue(pricePerVolumeToPerGallon(v, units), 3),
        ),
        total_cost: editTotalCost || null,
        is_fill_up: editIsFillUp,
        mpg: storedUnlessUnchanged(editMpg, editStart?.mpg ?? "", editStart?.log.mpg ?? null, (v) =>
          fieldValue(economyToMpg(v, economyUnit(units)), 2),
        ),
        octane: editOctane ? Number(editOctane) : null,
        cetane: editCetane ? Number(editCetane) : null,
        gas_brand: editGasBrand || null,
        location: editLocation || null,
        additive: editAdditive || null,
        notes: editNotes || null,
      }),
    onSuccess: () => {
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["fuel-logs", assetId] });
    },
  });

  function handleEditSubmit(event: FormEvent, id: string) {
    event.preventDefault();
    // Gallons is no longer required here either -- otherwise a date-only
    // entry could be created but never edited and re-saved.
    updateMutation.mutate(id);
  }

  /** Sum of a column across swipes, or null when nothing was entered at all.
   *  null (not 0) is what distinguishes "didn't record the volume" from a
   *  genuine zero -- the backend stores null and MPG skips it. */
  function sumSwipes(field: "gallons" | "cost"): string | null {
    const values = swipes.map((s) => s[field].trim()).filter((v) => v !== "");
    if (values.length === 0) return null;
    const total = values.reduce((acc, v) => acc + (Number(v) || 0), 0);
    // Trim float noise (0.1 + 0.2) without imposing fixed decimals on a
    // value the user may have typed to three places.
    return String(Number(total.toFixed(3)));
  }

  const totalGallons = sumSwipes("gallons");
  const totalCost = sumSwipes("cost");

  function updateSwipe(index: number, field: "gallons" | "cost", value: string) {
    setSwipes((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  const createMutation = useMutation({
    mutationFn: () =>
      createFuelLog({
        asset_id: assetId,
        performed_at: performedAt,
        odometer_reading: odometerReading ? readingStored(Number(odometerReading)) : null,
        gallons: totalGallons != null ? fieldValue(volumeToGallons(Number(totalGallons), units), 3) : null,
        total_cost: totalCost,
        is_fill_up: isFillUp,
      }),
    onSuccess: (log) => {
      setOdometerReading("");
      setSwipes([{ gallons: "", cost: "" }]);
      setIsFillUp(true);
      if (pendingFiles.length > 0) {
        const files = pendingFiles;
        setPendingFiles([]);
        uploadPendingAttachments("fuel_log", log.id, files).then(() =>
          queryClient.invalidateQueries({ queryKey: ["attachments", "fuel_log", log.id] }),
        );
      }
      queryClient.invalidateQueries({ queryKey: ["fuel-logs", assetId] });
      if (tracksEconomy) {
        // The list with the new fill-up in it, then what to say about it.
        queryClient
          .fetchQuery({ queryKey: ["fuel-logs", assetId], queryFn: () => listFuelLogs(assetId) })
          .then((fresh) => setSavedFillUp(afterSave(fresh, log.id, units)))
          .catch(() => {});
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteFuelLog(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["fuel-logs", assetId] }),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // Date is the only required field -- the date input is `required` and
    // defaults to today, so reaching here means we have one. An entry can be
    // jotted down at the pump and completed later.
    createMutation.mutate();
  }

  // Mirrors AssetDetailPage.tsx's confirm() guard (Vikunja #34) -- extended
  // to fuel/service/trip records per explicit follow-up request rather than
  // left as a latent gap like the other unguarded deletes in this app.
  function handleDelete(logId: string, performedAt: string) {
    if (window.confirm(t("Permanently delete the fuel-up from {date}? This cannot be undone.", { date: formatDate(performedAt.slice(0, 10)) }))) {
      deleteMutation.mutate(logId);
    }
  }

  return (
    <section>
      <h2>{t("Fuel log")}</h2>
      <form className="inline-form" onSubmit={handleSubmit}>
        <input type="date" value={performedAt} onChange={(e) => setPerformedAt(e.target.value)} required />
        <input
          {...WHOLE_NUMBER_INPUT}
          placeholder={readingPlaceholder}
          value={odometerReading}
          onChange={(e) => setOdometerReading(e.target.value)}
        />
        {swipes.map((swipe, i) => (
          <span key={i} className="fuel-swipe-row">
            <input
              type="number"
              step="0.001"
              placeholder={swipes.length > 1 ? t("{volume} (swipe {n})", { volume, n: i + 1 }) : volume}
              value={swipe.gallons}
              onChange={(e) => updateSwipe(i, "gallons", e.target.value)}
            />
            <input
              type="number"
              step="0.01"
              placeholder={swipes.length > 1 ? t("Cost (swipe {n})", { n: i + 1 }) : t("Total cost")}
              value={swipe.cost}
              onChange={(e) => updateSwipe(i, "cost", e.target.value)}
            />
            {swipes.length > 1 && (
              <button
                type="button"
                className="link-button"
                aria-label={t("Remove swipe {n}", { n: i + 1 })}
                onClick={() => setSwipes((rows) => rows.filter((_, r) => r !== i))}
              >
                {t("×")}
              </button>
            )}
          </span>
        ))}
        <button
          type="button"
          className="link-button"
          onClick={() => setSwipes((rows) => [...rows, { gallons: "", cost: "" }])}
        >
          {t("+ Another swipe")}
        </button>
        {swipes.length > 1 && (
          <span className="fuel-swipe-total">
            = {totalGallons ?? "—"} {volumeLabel(units)}
            {totalCost ? ` · ${formatMoney(totalCost)}` : ""}
          </span>
        )}
        <label className="check-label" style={{ marginBottom: 0 }}>
          <input type="checkbox" checked={isFillUp} onChange={(e) => setIsFillUp(e.target.checked)} />
          {t("Full tank")}
        </label>
        <button type="submit" disabled={createMutation.isPending}>
          {t("Add fuel-up")}
        </button>
      </form>
      <PendingAttachmentPicker files={pendingFiles} onFilesChange={setPendingFiles} />
      {savedFillUp && <FillUpSavedDialog saved={savedFillUp} units={units} assetName={asset.name} onOk={() => setSavedFillUp(null)} />}

      {isLoading && <p>{t("Loading…")}</p>}
      <ul className="record-list">
        {logs?.map((log) =>
          editingId === log.id ? (
            <li key={log.id}>
              <form className="record-edit-form" onSubmit={(e) => handleEditSubmit(e, log.id)}>
                <div className="field-grid field-compact">
                  <GridField label={t("Date")} type="date" value={editPerformedAt} onChange={setEditPerformedAt} />
                  <GridField
                    label={readingPlaceholder}
                    {...WHOLE_NUMBER_INPUT}
                    value={editOdometerReading}
                    onChange={setEditOdometerReading}
                  />
                  <GridField
                    label={volume}
                    type="number"
                    step="0.001"
                    value={editGallons}
                    onChange={setEditGallons}
                  />
                  <GridField
                    label={perVolume}
                    type="number"
                    step="0.001"
                    value={editCostPerGallon}
                    onChange={setEditCostPerGallon}
                  />
                  <GridField
                    label={t("Total cost")}
                    type="number"
                    step="0.01"
                    value={editTotalCost}
                    onChange={setEditTotalCost}
                  />
                  {/* Hidden, not cleared: a value already stored is saved back unchanged. */}
                  {tracksEconomy && (
                    <GridField
                      label={economyLabelFor(economyUnit(units))}
                      type="number"
                      step="0.01"
                      value={editMpg}
                      onChange={setEditMpg}
                    />
                  )}
                  <GridField label={t("Octane")} type="number" value={editOctane} onChange={setEditOctane} />
                  <GridField label={t("Cetane")} type="number" value={editCetane} onChange={setEditCetane} />
                  <GridField label={t("Gas brand")} value={editGasBrand} onChange={setEditGasBrand} />
                  <GridField label={t("Location")} value={editLocation} onChange={setEditLocation} />
                  <GridField label={t("Additive")} value={editAdditive} onChange={setEditAdditive} />
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={editIsFillUp}
                      onChange={(e) => setEditIsFillUp(e.target.checked)}
                    />
                    {t("Full tank")}
                  </label>
                  <div className="field-full form-field">
                    <label htmlFor="fuel-edit-notes">{t("Notes")}</label>
                    <textarea
                      id="fuel-edit-notes"
                      rows={2}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-actions" style={{ marginTop: 12 }}>
                  <button type="submit" disabled={updateMutation.isPending}>
                    {t("Save")}
                  </button>
                  <button type="button" className="secondary" onClick={() => setEditingId(null)}>
                    {t("Cancel")}
                  </button>
                </div>
              </form>
            </li>
          ) : (
            <li key={log.id}>
              <div className="record-row">
                <span className="record-date">{formatDate(log.performed_at.slice(0, 10))}</span>
                <span className="record-category">{log.is_fill_up ? t("full tank") : t("partial")}</span>
                <span className="record-description">
                  {/* A null volume renders as nothing at all in JSX, which
                      would leave a stray " gal" — say so explicitly instead. */}
                  {log.gallons != null
                    ? `${volumeForDisplay(Number(log.gallons), units).toLocaleString(locale(), { maximumFractionDigits: 3 })} ${volumeLabel(units)}`
                    : t("volume not recorded")}
                  {log.odometer_reading != null
                    ? readingIsHours
                      ? " " + t("at {reading} {unit}", { reading: log.odometer_reading, unit: t("hrs") })
                      : " " + t("at {reading} {unit}", { reading: readingShown(log.odometer_reading), unit: distanceLabel(units) })
                    : ""}
                  {log.gas_brand ? ` • ${log.gas_brand}` : ""}
                  {log.location ? ` • ${log.location}` : ""}
                </span>
                <span className="record-cost">
                  {log.total_cost != null ? formatMoney(log.total_cost) : ""}
                  {trends?.get(log.id) && (
                    <span className="record-economy">
                      {trends.get(log.id)!.economy.toLocaleString(locale(), {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}{" "}
                      {economyUnitLabel(units)}
                      {trends.get(log.id)!.vsPrevious && (
                        <TrendChip comparison={trends.get(log.id)!.vsPrevious!} units={units} />
                      )}
                    </span>
                  )}
                </span>
                <div className="record-actions">
                  <button type="button" onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}>
                    {expandedId === log.id ? t("Hide photos") : t("Photos")}
                  </button>
                  <button type="button" onClick={() => startEdit(log)}>
                    {t("Edit")}
                  </button>
                  <button type="button" className="danger" onClick={() => handleDelete(log.id, log.performed_at)}>
                    {t("Delete")}
                  </button>
                </div>
              </div>
              {/* notes/gas_brand/location/octane/cetane/additive/mpg all sync down from
                  mobile (the only place they're currently editable, see this file's top
                  comment) but were never rendered anywhere here -- Vikunja #99. */}
              {log.notes && <div className="record-notes">{log.notes}</div>}
              {expandedId === log.id && <AttachmentsSection entityType="fuel_log" entityId={log.id} />}
            </li>
          ),
        )}
      </ul>
      {logs?.length === 0 && <p>{t("No fuel-ups logged yet.")}</p>}
    </section>
  );
}
