// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { deleteAsset, getAsset, listAssets, updateAsset } from "../../api/assets";
import { useHouseholdMembers } from "../household/useHouseholdMembers";
import type { Asset, AssetCreateInput } from "../../api/types";
import { formatMoney } from "../../lib/format";
import { GridField } from "../../components/GridField";
import { MaintenanceRecordsSection } from "../maintenance/MaintenanceRecordsSection";
import { MaintenanceAlertsSection } from "../schedules/MaintenanceAlertsSection";
import { distanceLabel, distanceToMiles, readingForDisplay, storedUnlessUnchanged } from "../../lib/units";
import { useUnitSystem } from "../units/useUnitSystem";
import { SchedulesSection } from "../schedules/SchedulesSection";
import { FuelLogsSection } from "../trips/FuelLogsSection";
import { TripLogsSection } from "../trips/TripLogsSection";
import { AttachmentsSection } from "../attachments/AttachmentsSection";
import { TabNav, type TabItem } from "../../components/ui/TabNav";
import { AssetOverview } from "./AssetOverview";
import { CostsSection } from "./CostsSection";
import { ServiceDefaultsFields } from "./ServiceDefaultsFields";
import { FuelEconomyPanel } from "../trips/FuelEconomyChart";
import { AssetProfilePhoto } from "./AssetProfilePhoto";
import { ASSET_TYPES, statusLabel } from "./assetTypes";
import { WHOLE_NUMBER_INPUT } from "../../components/wholeNumberInput";
import { locale, t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";
import { buildLocationTree, findNode, isLocation, locationOf, locationPath } from "../../lib/locations";
import { AssignAssets } from "../locations/AssignAssets";
import { LocationContents } from "../locations/LocationContents";
import { LocationSelect } from "../locations/LocationSelect";
import { useWebFeature } from "../../app/webFeatures";

export function AssetDetailPage() {
  const { id, tab } = useParams<{ id: string; tab?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: asset, isLoading } = useQuery({
    queryKey: ["assets", id],
    queryFn: () => getAsset(id!),
    enabled: !!id,
  });
  // Mileage is stored in miles and shown in the asset's units, as in the apps.
  const units = useUnitSystem(asset);
  const [mileageText, setMileageText] = useState("");
  // Its own effect: the household's units can arrive after the asset does.
  useEffect(() => {
    const miles = asset?.vehicle_details?.current_mileage;
    setMileageText(miles != null ? String(readingForDisplay(miles, units)) : "");
  }, [asset, units]);

  // For the Location picker, and a property's "At this property" list.
  const { data: allAssets } = useQuery({ queryKey: ["assets"], queryFn: () => listAssets() });
  // Locations is optional on the web (WEB_LOCATIONS); hidden, an asset keeps its location.
  const locationsOn = useWebFeature("locations");

  const { members, nameFor, pickerMembers, pickerLabel } = useHouseholdMembers();
  const [form, setForm] = useState<Partial<AssetCreateInput>>({});
  useEffect(() => {
    if (asset) {
      setForm({
        name: asset.name,
        notes: asset.notes ?? undefined,
        purchase_date: asset.purchase_date ?? undefined,
        purchase_cost: asset.purchase_cost ?? undefined,
        // Only sent (and only editable) once the asset is retired.
        ...(asset.status !== "active" ? { sale_price: asset.sale_price, sale_date: asset.sale_date } : {}),
        owner_user_id: asset.owner_user_id ?? undefined,
        location_asset_id: locationOf(asset),
        vehicle_details: asset.vehicle_details ? { ...asset.vehicle_details } : undefined,
        equipment_details: asset.equipment_details ? { ...asset.equipment_details } : undefined,
        property_details: asset.property_details ? { ...asset.property_details } : undefined,
        valuable_details: asset.valuable_details ? { ...asset.valuable_details } : undefined,
        // Seeded from what is stored, not left blank: the server reads an absent
        // key as "leave alone" and a null as "clear", so a blank form here would
        // erase every remembered spec on the first Save.
        service_defaults: asset.service_defaults ? { ...asset.service_defaults } : undefined,
      });
    }
  }, [asset]);

  const saveMutation = useMutation({
    mutationFn: () => updateAsset(id!, form),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["assets", id] }),
  });

  // Deliberately its own mutation, independent of the Save button below —
  // retiring is a one-click status flip, not something that should also
  // silently commit whatever unsaved edits happen to be sitting in the rest
  // of the form at the time. Calls the same PATCH /assets/{id} as Save, but
  // the backend only touches vehicle_details/equipment_details/property_details
  // when they're present in the request body (app/api/v1/assets.py's
  // `if payload.vehicle_details:` guards) -- sending status alone here never
  // risks wiping them, unlike the bug this mirrors on mobile (Vikunja #106,
  // fixed there with a dedicated writeDetails-free repository method; the
  // backend never had that bug since it does a real partial update).
  const statusMutation = useMutation({
    mutationFn: (change: Pick<AssetCreateInput, "status" | "sale_price" | "sale_date">) => updateAsset(id!, change),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["assets", id] }),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteAsset(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      navigate("/inventory");
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    saveMutation.mutate();
  }

  // A single click here used to delete the asset outright, no confirmation
  // at all -- lost a real vehicle's full history this way once (Vikunja
  // #34). Mirrors AdminHouseholdsSection.tsx's existing confirm() pattern.
  function handleDelete() {
    if (window.confirm(t("Permanently delete \"{name}\" and all its maintenance, fuel, and trip history? This cannot be undone.", { name: asset?.name }))) {
      deleteMutation.mutate();
    }
  }

  // "Retire"/"Restore" terminology and confirm() text mirror the mobile
  // apps' AssetFormView.swift/AssetFormScreen.kt exactly (Vikunja #106) --
  // this used to say "Archive"/"Activate" with no confirmation at all,
  // diverging from mobile on both wording and safety for what's the same
  // underlying status flip.
  function handleToggleStatus() {
    if (!asset) return;
    if (asset.status === "active") {
      if (
        window.confirm(
          t("Retire \"{name}\"? This will move it to the retired section. You can still view its history, but it won't appear in active lists.", { name: asset.name }),
        )
      ) {
        // Optional, like the mobile apps' retire dialog: blank means it
        // wasn't sold (scrapped, given away). Dated today; the Sale section
        // of the form can change it afterwards.
        const answer = window.prompt(t("What did it sell for? Leave blank if it wasn't sold."), "");
        if (answer === null) return;
        const cleaned = answer.trim().replace(/^\$/, "").replace(/,/g, "");
        const price = cleaned === "" ? null : Number(cleaned);
        if (price !== null && (!Number.isFinite(price) || price < 0)) {
          window.alert(t("Enter the sale price as a number, like 8500."));
          return;
        }
        statusMutation.mutate({
          status: "archived",
          sale_price: price,
          sale_date: price === null ? null : new Date().toLocaleDateString("en-CA"),
        });
      }
    } else if (
      window.confirm(
        t("Restore \"{name}\" to active? This will move it back to your active list.", { name: asset.name }) +
          (asset.sale_price != null ? " " + t("The recorded sale price will be cleared.") : ""),
      )
    ) {
      // Same as mobile: restoring means it wasn't sold after all.
      statusMutation.mutate({ status: "active", sale_price: null, sale_date: null });
    }
  }

  if (isLoading || !asset) return <p>{t("Loading…")}</p>;

  const assetTypeLabel = ASSET_TYPES.find((t) => t.value === asset.asset_type)?.label ?? asset.asset_type;

  // One tab per kind of record, each a real address (/assets/<id>/<tab>).
  // The page used to stack all of these in a single scroll several screens
  // long. The edit form's state lives in this component, which stays
  // mounted across tab changes, so unsaved edits survive a look at another
  // tab.
  const base = `/assets/${asset.id}`;
  const isVehicle = asset.asset_type === "vehicle";
  const tabs: (TabItem & { key: string })[] = [
    { key: "overview", to: base, label: t("Overview"), end: true },
    { key: "service", to: `${base}/service`, label: t("Service") },
    // Fill-ups for equipment too, as in the apps (hours or odometer: fuelReading.ts).
    ...(isVehicle || asset.asset_type === "equipment" ? [{ key: "fuel", to: `${base}/fuel`, label: t("Fuel") }] : []),
    ...(isVehicle ? [{ key: "trips", to: `${base}/trips`, label: t("Trips") }] : []),
    { key: "costs", to: `${base}/costs`, label: t("Costs") },
    { key: "reminders", to: `${base}/reminders`, label: t("Reminders") },
    // Every asset's Library (owner, 2026-12-17): manuals, receipts, warranties.
    // Was valuables-only as "Documents"; the path stays /documents for old links.
    { key: "documents", to: `${base}/documents`, label: t("Library") },
    { key: "details", to: `${base}/details`, label: t("Details") },
  ];
  const activeTab = tab ?? "overview";
  if (!tabs.some((t) => t.key === activeTab)) return <Navigate to={base} replace />;

  return (
    <div className="asset-detail-page">
      <nav className="page-trail" aria-label={t("Breadcrumb")}>
        <Link to="/inventory">{t("Assets")}</Link>
        <span aria-hidden="true">/</span>
      </nav>
      <header className="asset-header">
        <div className="asset-header-left">
          <div className="header-top-row">
            <span className="asset-type-badge">{assetTypeLabel}</span>
            <h1>{asset.name}</h1>
            <span className={`status-pill status-${asset.status}`}>{statusLabel(asset.status)}</span>
          </div>
        </div>
        <div className="asset-header-right">
          <button
            type="button"
            className={asset.status === "active" ? "danger" : "secondary"}
            disabled={statusMutation.isPending}
            onClick={handleToggleStatus}
          >
            {asset.status === "active" ? t("Retire") : t("Restore to Active")}
          </button>
          <button type="button" className="danger" onClick={handleDelete} disabled={deleteMutation.isPending}>
            {t("Delete")}
          </button>
        </div>
      </header>

      <TabNav label={t("Asset sections")} items={tabs} />

      {activeTab === "overview" && (
        <div className="asset-bottom">
          <AssetOverview asset={asset} />
          {locationsOn && isLocation(asset) && <AtThisProperty propertyId={asset.id} assets={allAssets ?? []} />}
          <section className="asset-detail-panel">
            <MaintenanceAlertsSection
              assetId={asset.id}
              assetType={asset.asset_type}
              currentUsage={asset.vehicle_details?.current_mileage ?? null}
              units={units}
            />
          </section>
        </div>
      )}

      <form className="asset-body" onSubmit={handleSubmit} hidden={activeTab !== "details"}>
        <section className="asset-info-panel">
          <AssetProfilePhoto asset={asset} />

          <h2>{t("Information")}</h2>
          <div className="field-grid">
            <GridField label={t("Name")} value={form.name ?? ""} onChange={(v) => setForm({ ...form, name: v })} />
            {(members?.length ?? 0) > 1 && (
              <div>
                <label htmlFor="asset-owner">{t("Owner")}</label>
                <select
                  id="asset-owner"
                  value={form.owner_user_id ?? ""}
                  onChange={(e) => setForm({ ...form, owner_user_id: e.target.value || undefined })}
                >
                  <option value="">{t("Unassigned")}</option>
                  {pickerMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {pickerLabel(m)}
                    </option>
                  ))}
                </select>
                <span className="field-hint">
                  {t("Only affects who sees this under “Only show my stuff”. Everyone in the household can still view and edit it.")}
                </span>
              </div>
            )}
            {locationsOn && (
              <div>
                <label htmlFor="asset-location">{t("Location")}</label>
                <LocationSelect
                  id="asset-location"
                  assets={allAssets ?? []}
                  asset={asset}
                  value={form.location_asset_id ?? null}
                  onChange={(location) => setForm({ ...form, location_asset_id: location })}
                />
                <span className="field-hint">
                  {isLocation(asset)
                    ? t("The property this one is part of, such as the house a shed belongs to.")
                    : t("The property it's at. Every property is a location.")}
                </span>
              </div>
            )}
            <div className="field-full">
              <label>{t("Notes")}</label>
              <textarea
                rows={4}
                value={form.notes ?? ""}
                placeholder={t("Add notes about this asset…")}
                onChange={(e) => setForm({ ...form, notes: e.target.value || undefined })}
              />
            </div>
          </div>

          <h2 style={{ marginTop: 24 }}>{t("Purchase")}</h2>
          <div className="field-grid">
            <GridField
              label={t("Purchase date")}
              type="date"
              value={form.purchase_date ?? ""}
              onChange={(v) => setForm({ ...form, purchase_date: v || undefined })}
            />
            <GridField
              label={t("Purchase cost")}
              type="number"
              step="0.01"
              min="0"
              value={form.purchase_cost ?? ""}
              placeholder="0.00"
              onChange={(v) => setForm({ ...form, purchase_cost: v ? Number(v) : undefined })}
            />
          </div>

          {asset.status !== "active" && (
            <>
              <h2 style={{ marginTop: 24 }}>{t("Sale")}</h2>
              <div className="field-grid">
                <GridField
                  label={t("Sale date")}
                  type="date"
                  value={form.sale_date ?? ""}
                  onChange={(v) => setForm({ ...form, sale_date: v || null })}
                />
                <GridField
                  label={t("Sale price")}
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.sale_price ?? ""}
                  placeholder={t("Not sold")}
                  onChange={(v) => setForm({ ...form, sale_price: v ? Number(v) : null })}
                />
              </div>
            </>
          )}

          {asset.asset_type === "vehicle" && (
            <>
              <h2 style={{ marginTop: 24 }}>{t("Vehicle details")}</h2>
              <div className="field-grid field-compact">
                <GridField
                  label={t("Make")}
                  value={form.vehicle_details?.make ?? ""}
                  onChange={(v) => setForm({ ...form, vehicle_details: { ...form.vehicle_details, make: v } })}
                />
                <GridField
                  label={t("Model")}
                  value={form.vehicle_details?.model ?? ""}
                  onChange={(v) => setForm({ ...form, vehicle_details: { ...form.vehicle_details, model: v } })}
                />
                <GridField
                  label={t("Year")}
                  type="number"
                  value={form.vehicle_details?.year ?? ""}
                  placeholder={t("YYYY")}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      vehicle_details: { ...form.vehicle_details, year: v ? Number(v) : null },
                    })
                  }
                />
                <GridField
                  label={t("License plate")}
                  value={form.vehicle_details?.license_plate ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, vehicle_details: { ...form.vehicle_details, license_plate: v } })
                  }
                />
                {/* Its unit follows the asset's unit system; the old free-text "Mileage
                    unit" field only relabelled the number, which is always stored in miles. */}
                <GridField
                  label={t("Current mileage ({unit})", { unit: distanceLabel(units) })}
                  {...WHOLE_NUMBER_INPUT}
                  value={mileageText}
                  placeholder="0"
                  onChange={(v) => {
                    setMileageText(v);
                    const shownAtStart =
                      asset.vehicle_details?.current_mileage != null
                        ? String(readingForDisplay(asset.vehicle_details.current_mileage, units))
                        : "";
                    setForm({
                      ...form,
                      vehicle_details: {
                        ...form.vehicle_details,
                        current_mileage: storedUnlessUnchanged(v, shownAtStart, asset.vehicle_details?.current_mileage ?? null, (n) =>
                          distanceToMiles(n, units),
                        ),
                      },
                    });
                  }}
                />
                <GridField
                  label={t("Fuel type")}
                  value={form.vehicle_details?.fuel_type ?? ""}
                  placeholder={t("e.g. Gasoline")}
                  onChange={(v) =>
                    setForm({ ...form, vehicle_details: { ...form.vehicle_details, fuel_type: v || null } })
                  }
                />
              </div>
            </>
          )}

          {asset.asset_type === "equipment" && (
            <>
              <h2 style={{ marginTop: 24 }}>{t("Equipment details")}</h2>
              <div className="field-grid field-compact">
                <GridField
                  label={t("Manufacturer")}
                  value={form.equipment_details?.manufacturer ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, equipment_details: { ...form.equipment_details, manufacturer: v } })
                  }
                />
                <GridField
                  label={t("Model number")}
                  value={form.equipment_details?.model_number ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, equipment_details: { ...form.equipment_details, model_number: v } })
                  }
                />
                <GridField
                  label={t("Serial number")}
                  value={form.equipment_details?.serial_number ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, equipment_details: { ...form.equipment_details, serial_number: v } })
                  }
                />
                <GridField
                  label={t("Warranty expiration")}
                  type="date"
                  value={form.equipment_details?.warranty_expiration ?? ""}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      equipment_details: { ...form.equipment_details, warranty_expiration: v || null },
                    })
                  }
                />
                <div className="form-field">
                  <label htmlFor="equipment-fuel-reading">{t("Fill-ups record")}</label>
                  <select
                    id="equipment-fuel-reading"
                    value={form.equipment_details?.fuel_reading_unit === "odometer" ? "odometer" : "hours"}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        equipment_details: { ...form.equipment_details, fuel_reading_unit: e.target.value },
                      })
                    }
                  >
                    <option value="hours">{t("Hours")}</option>
                    <option value="odometer">{t("Odometer (miles, with MPG)")}</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {asset.asset_type === "valuable" && (
            <>
              <h2 style={{ marginTop: 24 }}>{t("Valuable details")}</h2>
              <div className="field-grid field-compact">
                <GridField
                  label={t("Manufacturer")}
                  value={form.valuable_details?.manufacturer ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, valuable_details: { ...form.valuable_details, manufacturer: v } })
                  }
                />
                <GridField
                  label={t("Model number")}
                  value={form.valuable_details?.model_number ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, valuable_details: { ...form.valuable_details, model_number: v } })
                  }
                />
                <GridField
                  label={t("Serial number")}
                  value={form.valuable_details?.serial_number ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, valuable_details: { ...form.valuable_details, serial_number: v } })
                  }
                />
                <GridField
                  label={t("Warranty expiration")}
                  type="date"
                  value={form.valuable_details?.warranty_expiration ?? ""}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      valuable_details: { ...form.valuable_details, warranty_expiration: v || null },
                    })
                  }
                />
                <GridField
                  label={t("Store / purchased at")}
                  value={form.valuable_details?.purchase_location ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, valuable_details: { ...form.valuable_details, purchase_location: v || null } })
                  }
                />
              </div>
            </>
          )}

          {(asset.asset_type === "property" || asset.asset_type === "home_system") && (
            <>
              <h2 style={{ marginTop: 24 }}>{t("Property details")}</h2>
              <div className="field-grid field-compact">
                <GridField
                  label={t("Address")}
                  value={form.property_details?.address ?? ""}
                  onChange={(v) => setForm({ ...form, property_details: { ...form.property_details, address: v } })}
                />
                <GridField
                  label={t("Install date")}
                  type="date"
                  value={form.property_details?.install_date ?? ""}
                  onChange={(v) =>
                    setForm({ ...form, property_details: { ...form.property_details, install_date: v || null } })
                  }
                />
              </div>
            </>
          )}

          <ServiceDefaultsFields
            assetType={asset.asset_type}
            value={form.service_defaults}
            onChange={(patch) => setForm({ ...form, service_defaults: { ...form.service_defaults, ...patch } })}
          />

          <div className="form-actions" style={{ marginTop: 24 }}>
            <button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? t("Saving…") : t("Save")}
            </button>
            {saveMutation.isSuccess && <span>{t("Saved.")}</span>}
          </div>
        </section>

        <aside className="asset-sidebar">
          <section className="meta-panel">
            <h2>{t("Metadata")}</h2>
            <dl className="meta-list">
              <dt>{t("Created")}</dt>
              <dd>{new Date(asset.created_at).toLocaleDateString(locale(), { year: "numeric", month: "long", day: "numeric" })}</dd>
              <dt>{t("Last updated")}</dt>
              <dd>
                {new Date(asset.updated_at).toLocaleDateString(locale(), { year: "numeric", month: "long", day: "numeric" })}
                {/* Null for rows that predate the attribution column and for
                    imported rows — omit the clause entirely rather than
                    printing "by unknown". */}
                {asset.updated_by_user_id && <> {t("by {name}", { name: nameFor(asset.updated_by_user_id) })}</>}
              </dd>
              {(members?.length ?? 0) > 1 && (
                <>
                  <dt>{t("Owner")}</dt>
                  <dd>{nameFor(asset.owner_user_id) ?? t("Unassigned")}</dd>
                </>
              )}
              {asset.purchase_cost != null && (
                <>
                  <dt>{t("Purchase cost")}</dt>
                  <dd>
                    {formatMoney(asset.purchase_cost)}
                  </dd>
                </>
              )}
              {asset.sale_price != null && (
                <>
                  <dt>{t("Sold for")}</dt>
                  <dd>
                    {formatMoney(asset.sale_price)}
                    {asset.sale_date ? ` on ${asset.sale_date}` : ""}
                  </dd>
                </>
              )}
              {asset.vehicle_details?.current_mileage != null && (
                <>
                  <dt>{t("Mileage")}</dt>
                  <dd>
                    {readingForDisplay(asset.vehicle_details.current_mileage, units).toLocaleString(locale())} {distanceLabel(units)}
                  </dd>
                </>
              )}
            </dl>
          </section>
        </aside>
      </form>

      <div className="asset-bottom">
        {activeTab === "service" && (
          <section className="asset-detail-panel">
            <MaintenanceRecordsSection assetId={asset.id} assetType={asset.asset_type} units={units} />
          </section>
        )}
        {activeTab === "reminders" && (
          <section className="asset-detail-panel">
            <SchedulesSection assetId={asset.id} assetType={asset.asset_type} units={units} />
          </section>
        )}
        {activeTab === "documents" && (
          <section className="asset-detail-panel">
            <h2>{t("Library")}</h2>
            <p className="field-hint">{t("Manuals, receipts, warranties and other PDFs or photos for this item.")}</p>
            <AttachmentsSection
              entityType="asset"
              entityId={asset.id}
              addButtonLabel={t("Add Documents or Photos")}
              emptyLabel={t("Nothing in the library yet.")}
              layout="list"
            />
          </section>
        )}
        {activeTab === "trips" && (
          <section className="asset-detail-panel">
            <TripLogsSection assetId={asset.id} units={units} />
          </section>
        )}
        {activeTab === "fuel" && (
          <>
            <section className="asset-detail-panel">
              <FuelEconomyPanel asset={asset} />
            </section>
            <section className="asset-detail-panel">
              <FuelLogsSection asset={asset} />
            </section>
          </>
        )}
        {activeTab === "costs" && (
          <section className="asset-detail-panel">
            <CostsSection asset={asset} />
          </section>
        )}
      </div>
    </div>
  );
}

/** On a property's Overview: what's at it, and at each property inside it. */
function AtThisProperty({ propertyId, assets }: { propertyId: string; assets: Asset[] }) {
  const active = assets.filter((a) => a.status === "active");
  const node = findNode(buildLocationTree(active).roots, propertyId);
  if (!node) return null;
  const parent = locationOf(node.property);
  return (
    <section className="asset-detail-panel">
      <h2>{t("At this property")}</h2>
      {parent && (
        <p className="field-hint">
          {tr("Part of {place}.", {
            place: <Link to={`/assets/${parent}`}>{locationPath(active, parent)}</Link>,
          })}
        </p>
      )}
      <LocationContents assets={node.assets} inside={node.children} />
      <AssignAssets assets={assets} locationId={propertyId} key={propertyId} />
      <p className="field-hint">
        <Link to={`/locations?at=${propertyId}`}>{t("Show on the Locations page")}</Link>
      </p>
    </section>
  );
}
