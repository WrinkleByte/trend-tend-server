// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createMaintenanceRecord,
  deleteMaintenanceRecord,
  listMaintenanceRecords,
  updateMaintenanceRecord,
} from "../../api/maintenanceRecords";
import { listMaintenanceSchedules, updateMaintenanceSchedule } from "../../api/maintenanceSchedules";
import {
  categoriesForAssetType,
  categoryLabel,
  CUSTOM_CATEGORY_VALUE,
  displayCategory,
  recordMatchesSchedule,
} from "../schedules/maintenanceAlerts";
import type { MaintenanceRecord, MaintenanceSchedule } from "../../api/types";
import { uploadPendingAttachments } from "../../api/attachments";
import { AttachmentsSection } from "../attachments/AttachmentsSection";
import { PendingAttachmentPicker } from "../attachments/PendingAttachmentPicker";
import { GridField } from "../../components/GridField";
import { WHOLE_NUMBER_INPUT } from "../../components/wholeNumberInput";
import { formatDate, formatMoney } from "../../lib/format";
import {
  BRAND,
  CAPACITY,
  FILTER_PART_NUMBER,
  FLUID_TYPE,
  brandLabel,
  filterLabel,
  filterPlaceholder,
  structuredFieldsFor,
} from "./recordStructuredFields";
import { distanceLabel, storedUnlessUnchanged, usageForDisplay, usageToStored, type UnitSystem } from "../../lib/units";
import { locale, t } from "../../i18n/index.ts";

export function MaintenanceRecordsSection({ assetId, assetType, units }: { assetId: string; assetType: string; units: UnitSystem }) {
  const CATEGORIES = categoriesForAssetType(assetType);
  // Same gating and labels as mobile's record form: only vehicles and
  // equipment carry a reading, and equipment's is engine hours. A distance
  // is stored in miles and shown in the asset's units, as in the apps.
  const tracksUsage = assetType === "vehicle" || assetType === "equipment";
  const usageLabel = assetType === "equipment" ? t("Hours") : t("Odometer ({unit})", { unit: distanceLabel(units) });
  const readingShown = (stored: number) => usageForDisplay(stored, assetType, units);
  const readingStored = (value: number) => usageToStored(value, assetType, units);
  const queryClient = useQueryClient();
  const { data: records, isLoading } = useQuery({
    queryKey: ["maintenance-records", assetId],
    queryFn: () => listMaintenanceRecords(assetId),
  });
  // Same query key MaintenanceAlertsSection.tsx uses -- shares its cache.
  // Needed here only to check for a matching active schedule right after a
  // record is created; the section itself has no schedule UI of its own.
  const { data: schedules } = useQuery({
    queryKey: ["maintenance-schedules", assetId],
    queryFn: () => listMaintenanceSchedules(assetId),
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [performedAt, setPerformedAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState(CATEGORIES[0]);
  // Vikunja: multi-category tagging -- additive to `category` above, which
  // stays the single "primary" value. Comma-joined into additional_categories
  // on save. A custom name typed via "Add new category" goes straight into
  // this set as free text (no CUSTOM_CATEGORY_VALUE sentinel needed here,
  // unlike the primary category, since there's no single paired free-text
  // field -- any entry not in CATEGORIES is displayed and matched verbatim).
  const [additionalCategories, setAdditionalCategories] = useState<Set<string>>(new Set());
  const [newAdditionalCategoryName, setNewAdditionalCategoryName] = useState("");
  const [description, setDescription] = useState("");
  const [cost, setCost] = useState("");
  const [odometerReading, setOdometerReading] = useState("");
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  function toggleAdditionalCategory(c: string) {
    setAdditionalCategories((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  }

  function toggleEditAdditionalCategory(c: string) {
    setEditAdditionalCategories((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  }

  // Edit-in-place state (Vikunja #111) -- only one row editable at a time.
  // Unlike the quick-add form above, this exposes every field the backend
  // tracks on a MaintenanceRecord (MaintenanceRecordUpdate schema) -- the
  // oil/fluid fields sync down from mobile, where they're the only place
  // currently editable, and had no web entry point at all before this.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPerformedAt, setEditPerformedAt] = useState("");
  const [editCategory, setEditCategory] = useState(CATEGORIES[0]);
  const [editCustomCategory, setEditCustomCategory] = useState("");
  const [editAdditionalCategories, setEditAdditionalCategories] = useState<Set<string>>(new Set());
  const [newEditAdditionalCategoryName, setNewEditAdditionalCategoryName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editCost, setEditCost] = useState("");
  const [editOdometerReading, setEditOdometerReading] = useState("");
  const [editOdometerStart, setEditOdometerStart] = useState<{ shown: string; stored: number | null }>({ shown: "", stored: null });
  const [editPerformedBy, setEditPerformedBy] = useState("");
  const [editOilViscosity, setEditOilViscosity] = useState("");
  const [editOilFormulation, setEditOilFormulation] = useState("");
  const [editOilMeetsDexos, setEditOilMeetsDexos] = useState(false);
  const [editFilterPartNumber, setEditFilterPartNumber] = useState("");
  const [editFluidType, setEditFluidType] = useState("");
  const [editCapacity, setEditCapacity] = useState("");
  const [editBrand, setEditBrand] = useState("");

  function startEdit(record: MaintenanceRecord) {
    setEditingId(record.id);
    setEditPerformedAt(record.performed_at.slice(0, 10));
    setEditCategory(record.category);
    setEditCustomCategory(record.custom_category ?? "");
    setEditAdditionalCategories(
      new Set((record.additional_categories ?? "").split(",").map((c) => c.trim()).filter(Boolean)),
    );
    setEditDescription(record.description ?? "");
    setEditCost(record.cost ?? "");
    const shown = record.odometer_reading != null ? String(readingShown(record.odometer_reading)) : "";
    setEditOdometerReading(shown);
    setEditOdometerStart({ shown, stored: record.odometer_reading });
    setEditPerformedBy(record.performed_by ?? "");
    setEditOilViscosity(record.oil_viscosity ?? "");
    setEditOilFormulation(record.oil_formulation ?? "");
    setEditOilMeetsDexos(record.oil_meets_dexos ?? false);
    setEditFilterPartNumber(record.filter_part_number ?? "");
    setEditFluidType(record.fluid_type ?? "");
    setEditCapacity(record.capacity ?? "");
    setEditBrand(record.brand ?? "");
  }

  const updateRecordMutation = useMutation({
    mutationFn: (id: string) =>
      updateMaintenanceRecord(id, {
        performed_at: editPerformedAt,
        category: editCategory,
        custom_category: editCategory === CUSTOM_CATEGORY_VALUE ? editCustomCategory || null : null,
        additional_categories:
          editAdditionalCategories.size > 0 ? Array.from(editAdditionalCategories).join(",") : null,
        description: editDescription || null,
        cost: editCost ? Number(editCost) : null,
        odometer_reading: storedUnlessUnchanged(editOdometerReading, editOdometerStart.shown, editOdometerStart.stored, readingStored),
        performed_by: editPerformedBy || null,
        // Nulled out (not just hidden) when the category no longer
        // matches -- otherwise a value left over from before the user
        // switched categories mid-edit would silently persist despite
        // the field no longer being shown at all. Mirrors the mobile
        // apps' save-time gating (MaintenanceRecordFormScreen.kt/
        // MaintenanceRecordFormView.swift), same category sets as the
        // conditional rendering above -- both from recordStructuredFields.ts.
        oil_viscosity: editCategory === "oil_change" ? editOilViscosity || null : null,
        oil_formulation: editCategory === "oil_change" ? editOilFormulation || null : null,
        oil_meets_dexos: editCategory === "oil_change" ? editOilMeetsDexos : null,
        ...structuredFieldsFor(editCategory, {
          filter_part_number: editFilterPartNumber,
          fluid_type: editFluidType,
          capacity: editCapacity,
          brand: editBrand,
        }),
      }),
    onSuccess: () => {
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["maintenance-records", assetId] });
    },
  });

  function handleEditSubmit(event: FormEvent, id: string) {
    event.preventDefault();
    updateRecordMutation.mutate(id);
  }

  // Vikunja #110: after a manually-added record, check for an active
  // schedule whose name matches its category and offer to clear it too --
  // mirrors mobile's ScheduleMatchConfirmationView (getActiveSchedulesForCategorySync),
  // including its "list every match individually, default all selected"
  // handling of duplicate same-name schedules.
  const [pendingMatch, setPendingMatch] = useState<{
    record: MaintenanceRecord;
    schedules: MaintenanceSchedule[];
    selected: Set<string>;
  } | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createMaintenanceRecord({
        asset_id: assetId,
        performed_at: performedAt,
        category,
        additional_categories: additionalCategories.size > 0 ? Array.from(additionalCategories).join(",") : null,
        description: description || null,
        cost: cost ? Number(cost) : null,
        odometer_reading: tracksUsage && odometerReading ? readingStored(Number(odometerReading)) : null,
      }),
    onSuccess: (record) => {
      setDescription("");
      setCost("");
      setOdometerReading("");
      setAdditionalCategories(new Set());
      if (pendingFiles.length > 0) {
        const files = pendingFiles;
        setPendingFiles([]);
        uploadPendingAttachments("record", record.id, files).then(() =>
          queryClient.invalidateQueries({ queryKey: ["attachments", "record", record.id] }),
        );
      }
      queryClient.invalidateQueries({ queryKey: ["maintenance-records", assetId] });

      const matches = (schedules ?? []).filter((s) => s.active && recordMatchesSchedule(record, s.name));
      if (matches.length > 0) {
        setPendingMatch({ record, schedules: matches, selected: new Set(matches.map((s) => s.id)) });
      }
    },
  });

  const clearMatchingSchedulesMutation = useMutation({
    mutationFn: async () => {
      if (!pendingMatch) return;
      const toClear = pendingMatch.schedules.filter((s) => pendingMatch.selected.has(s.id));
      await Promise.all(
        toClear.map((s) =>
          updateMaintenanceSchedule(s.id, {
            anchor_date: pendingMatch.record.performed_at,
            anchor_usage_value: pendingMatch.record.odometer_reading,
            dismissed_at: null,
          }),
        ),
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["maintenance-schedules", assetId] });
      setPendingMatch(null);
    },
  });

  function toggleMatchSelected(scheduleId: string) {
    setPendingMatch((prev) => {
      if (!prev) return prev;
      const selected = new Set(prev.selected);
      if (selected.has(scheduleId)) selected.delete(scheduleId);
      else selected.add(scheduleId);
      return { ...prev, selected };
    });
  }

  const deleteMutation = useMutation({
    mutationFn: (recordId: string) => deleteMaintenanceRecord(recordId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["maintenance-records", assetId] }),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    createMutation.mutate();
  }

  // Mirrors AssetDetailPage.tsx's confirm() guard (Vikunja #34) -- extended
  // to fuel/service/trip records per explicit follow-up request rather than
  // left as a latent gap like the other unguarded deletes in this app. This
  // is the exact entity type that prompted the follow-up (an accidental
  // single-click delete on this same section).
  function handleDelete(recordId: string, performedAt: string, category: string, customCategory: string | null) {
    const label = displayCategory(category, customCategory);
    if (window.confirm(t("Permanently delete this {label} record from {date}? This cannot be undone.", { label: label, date: formatDate(performedAt.slice(0, 10)) }))) {
      deleteMutation.mutate(recordId);
    }
  }

  return (
    <section>
      <h2>{t("Service history")}</h2>
      <form className="inline-form" onSubmit={handleSubmit}>
        <input type="date" value={performedAt} onChange={(e) => setPerformedAt(e.target.value)} required />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c)}
            </option>
          ))}
        </select>
        <textarea
          placeholder={t("Description")}
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <input
          type="number"
          step="0.01"
          placeholder={t("Cost")}
          value={cost}
          onChange={(e) => setCost(e.target.value)}
        />
        {tracksUsage && (
          <input
            {...WHOLE_NUMBER_INPUT}
            placeholder={usageLabel}
            aria-label={usageLabel}
            value={odometerReading}
            onChange={(e) => setOdometerReading(e.target.value)}
          />
        )}
        <button type="submit" disabled={createMutation.isPending}>
          {t("Add record")}
        </button>
      </form>
      <details className="additional-categories">
        <summary>
          {additionalCategories.size > 0 ? t("Additional categories ({n})", { n: additionalCategories.size }) : t("Additional categories")}
        </summary>
        <div className="additional-categories-list">
          {CATEGORIES.filter((c) => c !== CUSTOM_CATEGORY_VALUE).map((c) => (
            <label key={c}>
              <input
                type="checkbox"
                checked={additionalCategories.has(c)}
                onChange={() => toggleAdditionalCategory(c)}
              />
              {categoryLabel(c)}
            </label>
          ))}
          {/* Custom names already checked this session (typed via "Add"
              below) -- web has no remembered-custom-category list the way
              mobile does, so these only exist for the life of this form. */}
          {Array.from(additionalCategories)
            .filter((c) => !CATEGORIES.includes(c))
            .map((c) => (
              <label key={c}>
                <input
                  type="checkbox"
                  checked
                  onChange={() => toggleAdditionalCategory(c)}
                />
                {c}
              </label>
            ))}
        </div>
        <div className="additional-categories-add">
          <input
            placeholder={t("Add new category")}
            value={newAdditionalCategoryName}
            onChange={(e) => setNewAdditionalCategoryName(e.target.value)}
          />
          <button
            type="button"
            disabled={!newAdditionalCategoryName.trim()}
            onClick={() => {
              const trimmed = newAdditionalCategoryName.trim();
              if (!trimmed) return;
              setAdditionalCategories((prev) => new Set(prev).add(trimmed));
              setNewAdditionalCategoryName("");
            }}
          >
            {t("Add")}
          </button>
        </div>
      </details>
      <PendingAttachmentPicker files={pendingFiles} onFilesChange={setPendingFiles} />

      {pendingMatch && (
        <div className="schedule-match-prompt">
          <p>
            {pendingMatch.schedules.length === 1
              ? t("This matches an active reminder for this asset. Clear it too?")
              : t("This matches active reminders for this asset. Clear them too?")}
          </p>
          <ul>
            {pendingMatch.schedules.map((s) => (
              <li key={s.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={pendingMatch.selected.has(s.id)}
                    onChange={() => toggleMatchSelected(s.id)}
                  />
                  {s.name}
                  {s.next_due_date ? " " + t("(due {date})", { date: formatDate(s.next_due_date) }) : ""}
                </label>
              </li>
            ))}
          </ul>
          <div className="schedule-match-actions">
            <button
              type="button"
              onClick={() => clearMatchingSchedulesMutation.mutate()}
              disabled={clearMatchingSchedulesMutation.isPending || pendingMatch.selected.size === 0}
            >
              {t("Confirm")}
            </button>
            <button type="button" onClick={() => setPendingMatch(null)}>
              {t("Skip")}
            </button>
          </div>
        </div>
      )}

      {isLoading && <p>{t("Loading…")}</p>}
      <ul className="record-list">
        {records?.map((record) =>
          editingId === record.id ? (
            <li key={record.id}>
              <form className="record-edit-form" onSubmit={(e) => handleEditSubmit(e, record.id)}>
                <div className="field-grid field-compact">
                  <GridField
                    label={t("Date")}
                    type="date"
                    value={editPerformedAt}
                    onChange={setEditPerformedAt}
                  />
                  <div className="form-field">
                    <label htmlFor="record-edit-category">{t("Category")}</label>
                    <select
                      id="record-edit-category"
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                    >
                      {/* A record can carry a key this asset type's list no
                          longer offers (equipment records made before
                          Vikunja #554 used vehicle keys like "brakes").
                          Without its own option, the select would SHOW the
                          first option while still holding the old value. */}
                      {!CATEGORIES.includes(editCategory) && (
                        <option value={editCategory}>{categoryLabel(editCategory)}</option>
                      )}
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {categoryLabel(c)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {editCategory === CUSTOM_CATEGORY_VALUE && (
                    <GridField label={t("Custom category")} value={editCustomCategory} onChange={setEditCustomCategory} />
                  )}
                  <div className="field-full form-field">
                    <details className="additional-categories">
                      <summary>
                        {editAdditionalCategories.size > 0
                          ? t("Additional categories ({n})", { n: editAdditionalCategories.size })
                          : t("Additional categories")}
                      </summary>
                      <div className="additional-categories-list">
                        {CATEGORIES.filter((c) => c !== CUSTOM_CATEGORY_VALUE).map((c) => (
                          <label key={c}>
                            <input
                              type="checkbox"
                              checked={editAdditionalCategories.has(c)}
                              onChange={() => toggleEditAdditionalCategory(c)}
                            />
                            {categoryLabel(c)}
                          </label>
                        ))}
                        {Array.from(editAdditionalCategories)
                          .filter((c) => !CATEGORIES.includes(c))
                          .map((c) => (
                            <label key={c}>
                              <input
                                type="checkbox"
                                checked
                                onChange={() => toggleEditAdditionalCategory(c)}
                              />
                              {c}
                            </label>
                          ))}
                      </div>
                      <div className="additional-categories-add">
                        <input
                          placeholder={t("Add new category")}
                          value={newEditAdditionalCategoryName}
                          onChange={(e) => setNewEditAdditionalCategoryName(e.target.value)}
                        />
                        <button
                          type="button"
                          disabled={!newEditAdditionalCategoryName.trim()}
                          onClick={() => {
                            const trimmed = newEditAdditionalCategoryName.trim();
                            if (!trimmed) return;
                            setEditAdditionalCategories((prev) => new Set(prev).add(trimmed));
                            setNewEditAdditionalCategoryName("");
                          }}
                        >
                          {t("Add")}
                        </button>
                      </div>
                    </details>
                  </div>
                  <div className="field-full form-field">
                    <label htmlFor="record-edit-description">{t("Description")}</label>
                    <textarea
                      id="record-edit-description"
                      rows={3}
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                    />
                  </div>
                  <GridField label={t("Cost")} type="number" step="0.01" value={editCost} onChange={setEditCost} />
                  {/* Kept for any asset that already has a reading, so
                      editing can't hide (and keep) a stale value. */}
                  {(tracksUsage || record.odometer_reading != null) && (
                    <GridField
                      label={usageLabel}
                      {...WHOLE_NUMBER_INPUT}
                      value={editOdometerReading}
                      onChange={setEditOdometerReading}
                    />
                  )}
                  <GridField label={t("Performed by")} value={editPerformedBy} onChange={setEditPerformedBy} />
                  {/* Structured oil/fluid fields, meaningful only for
                      certain categories -- mirrors the exact category sets
                      the mobile apps gate these same fields on
                      (MaintenanceRecordFormScreen.kt/MaintenanceRecordFormView.swift).
                      Previously shown unconditionally regardless of
                      category, which is what prompted this. */}
                  {editCategory === "oil_change" && (
                    <>
                      <GridField label={t("Oil viscosity")} placeholder="e.g. 5W-30" value={editOilViscosity} onChange={setEditOilViscosity} />
                      <GridField label={t("Oil formulation")} placeholder={t("e.g. Synthetic")} value={editOilFormulation} onChange={setEditOilFormulation} />
                    </>
                  )}
                  {FILTER_PART_NUMBER.has(editCategory) && (
                    <GridField
                      label={filterLabel(editCategory)}
                      placeholder={filterPlaceholder(editCategory)}
                      value={editFilterPartNumber}
                      onChange={setEditFilterPartNumber}
                    />
                  )}
                  {BRAND.has(editCategory) && (
                    <GridField label={brandLabel(editCategory)} value={editBrand} onChange={setEditBrand} />
                  )}
                  {FLUID_TYPE.has(editCategory) && (
                    <GridField label={t("Fluid type")} value={editFluidType} onChange={setEditFluidType} />
                  )}
                  {CAPACITY.has(editCategory) && (
                    <GridField label={t("Capacity")} placeholder={t("e.g. 5 qt")} value={editCapacity} onChange={setEditCapacity} />
                  )}
                  {editCategory === "oil_change" && (
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={editOilMeetsDexos}
                        onChange={(e) => setEditOilMeetsDexos(e.target.checked)}
                      />
                      {t("Meets dexos spec")}
                    </label>
                  )}
                </div>
                <div className="form-actions" style={{ marginTop: 12 }}>
                  <button type="submit" disabled={updateRecordMutation.isPending}>
                    {t("Save")}
                  </button>
                  <button type="button" className="secondary" onClick={() => setEditingId(null)}>
                    {t("Cancel")}
                  </button>
                </div>
              </form>
            </li>
          ) : (
            <li key={record.id}>
              <div className="record-row">
                <span className="record-date">{formatDate(record.performed_at)}</span>
                <span className="record-category">{displayCategory(record.category, record.custom_category)}</span>
                <span className="record-description">
                  {record.description || "—"}
                  {record.odometer_reading != null
                    ? ` · ${assetType === "equipment" ? `${record.odometer_reading.toLocaleString(locale())} hrs` : `at ${readingShown(record.odometer_reading).toLocaleString(locale())} ${distanceLabel(units)}`}`
                    : ""}
                </span>
                <span className="record-cost">{record.cost != null ? formatMoney(record.cost) : ""}</span>
                <div className="record-actions">
                  <button type="button" onClick={() => setExpandedId(expandedId === record.id ? null : record.id)}>
                    {expandedId === record.id ? t("Hide photos") : t("Photos")}
                  </button>
                  <button type="button" onClick={() => startEdit(record)}>
                    {t("Edit")}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => handleDelete(record.id, record.performed_at, record.category, record.custom_category)}
                  >
                    {t("Delete")}
                  </button>
                </div>
              </div>
              {expandedId === record.id && <AttachmentsSection entityType="record" entityId={record.id} />}
            </li>
          ),
        )}
      </ul>
      {records?.length === 0 && <p>{t("No service history yet.")}</p>}
    </section>
  );
}
