// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Mirrors the FastAPI Pydantic response schemas field-for-field (snake_case,
// as sent over the wire) — see backend/app/schemas/*.py. Deliberately
// hand-written rather than generated for now; see ../../README.md.

export interface TokenResponse {
  access_token: string;
  // Always null for this app: it asks for cookie mode, so the server keeps
  // the refresh token in an HttpOnly cookie instead (Vikunja #93).
  refresh_token: string | null;
  token_type: string;
}

export type AssetType = "vehicle" | "equipment" | "property" | "home_system" | "valuable";
export type AssetStatus = "active" | "archived" | "disposed";

export interface VehicleDetails {
  vin: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  license_plate: string | null;
  current_mileage: number | null;
  mileage_unit: string;
  fuel_type: string | null;
  /** "imperial" / "metric", or null to follow the household. */
  unit_system_override?: string | null;
}

export interface EquipmentDetails {
  manufacturer: string | null;
  model_number: string | null;
  serial_number: string | null;
  warranty_expiration: string | null;
  unit_system_override?: string | null;
  /** What this equipment's fill-ups record: "hours" (default, also null) or "odometer". */
  fuel_reading_unit?: string | null;
}

export interface PropertyDetails {
  address: string | null;
  parent_asset_id: string | null;
  install_date: string | null;
}

export interface ValuableDetails {
  manufacturer: string | null;
  model_number: string | null;
  serial_number: string | null;
  warranty_expiration: string | null;
  // Where it was bought (store name) -- distinct from linked_property_asset_id
  // below, which is where it lives now.
  purchase_location: string | null;
  // Optional location -- deliberately separate from PropertyDetails'
  // parent_asset_id (property-to-property nesting); this just says "this
  // valuable is located at that property."
  linked_property_asset_id: string | null;
}

export interface Asset {
  id: string;
  household_id: string;
  asset_type: AssetType;
  name: string;
  notes: string | null;
  status: AssetStatus;
  purchase_date: string | null;
  purchase_cost: number | null;
  // What it sold for and when, recorded when retired. Both optional.
  sale_price: number | null;
  sale_date: string | null;
  // Set via POST /attachments?asset_id=..., cleared via
  // DELETE /assets/{id}/photo — not part of AssetCreateInput, same
  // reasoning as the backend's AssetCreate/AssetUpdate schemas.
  photo_attachment_id: string | null;
  // Optional owner within the household. A view filter only — everyone can
  // still see and edit every asset (see the backend's Asset.owner_user_id).
  // null means unassigned, which shows under every filter.
  owner_user_id: string | null;
  /** The property this asset is at (locations nest). Absent from servers before 1.14. */
  location_asset_id?: string | null;
  // Which household member last changed this row. Server-set, never sent by
  // a client. null for rows predating the column and for imported rows.
  updated_by_user_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  vehicle_details: VehicleDetails | null;
  equipment_details: EquipmentDetails | null;
  property_details: PropertyDetails | null;
  valuable_details: ValuableDetails | null;
  // Remembered service specs, one row per asset, any serviced type (backend card
  // #824). The fourteen legacy ones are ALSO still emitted inside vehicle_details
  // for apps that shipped before this table existed.
  service_defaults: ServiceDefaults | null;
}

/** One row per asset in the backend's service_defaults table: what the apps
 * prefill a maintenance record with and what the shopping cart searches for.
 * One nullable field set for every serviced asset type -- the per-type subset is
 * a screen decision, not a wire decision. `valuable` assets get no row. */
export interface ServiceDefaults {
  default_oil_viscosity: string | null;
  default_oil_formulation: string | null;
  default_oil_meets_dexos: boolean | null;
  default_oil_capacity: string | null;
  default_motor_oil_brand: string | null;
  default_oil_filter_part_number: string | null;
  default_oil_filter_brand: string | null;
  default_air_filter_part_number: string | null;
  default_air_filter_brand: string | null;
  default_fuel_filter_part_number: string | null;
  default_fuel_filter_brand: string | null;
  default_hydraulic_fluid_type: string | null;
  default_hydraulic_fluid_capacity: string | null;
  default_hvac_filter_size: string | null;
  default_hvac_filter_brand: string | null;
  default_water_filter_cartridge: string | null;
  default_water_filter_brand: string | null;
  default_transmission_fluid_type: string | null;
  default_transmission_filter_part_number: string | null;
  default_transmission_fluid_capacity: string | null;
  default_coolant_type: string | null;
  default_differential_front_fluid_type: string | null;
  default_differential_front_capacity: string | null;
  default_differential_rear_fluid_type: string | null;
  default_differential_rear_capacity: string | null;
}

export interface AssetCreateInput {
  asset_type: AssetType;
  name: string;
  notes?: string | null;
  // Update-only — a new asset always starts "active" (the backend model's
  // default), never sent on create; present here so `Partial<AssetCreateInput>`
  // stays the one type `updateAsset` needs, matching backend AssetUpdate.
  status?: AssetStatus;
  purchase_date?: string | null;
  purchase_cost?: number | null;
  // Unlike most fields here, null clears these and an absent key leaves
  // them alone (backend AssetUpdate checks which keys were sent).
  sale_price?: number | null;
  sale_date?: string | null;
  owner_user_id?: string | null;
  /** The property it is at; null moves it to no location. */
  location_asset_id?: string | null;
  vehicle_details?: Partial<VehicleDetails> | null;
  equipment_details?: Partial<EquipmentDetails> | null;
  property_details?: Partial<PropertyDetails> | null;
  valuable_details?: Partial<ValuableDetails> | null;
  // Key-presence aware on the server, like sale_price/sale_date: a key that is
  // absent leaves the stored value alone, a key set to null clears it.
  service_defaults?: Partial<ServiceDefaults> | null;
}

export interface MaintenanceRecord {
  id: string;
  household_id: string;
  asset_id: string;
  performed_at: string;
  performed_by: string | null;
  category: string;
  custom_category: string | null;
  additional_categories: string | null;
  description: string | null;
  cost: string | null;
  currency: string;
  odometer_reading: number | null;
  schedule_id: string | null;
  oil_viscosity: string | null;
  oil_formulation: string | null;
  oil_meets_dexos: boolean | null;
  filter_part_number: string | null;
  fluid_type: string | null;
  capacity: string | null;
  brand: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface MaintenanceRecordCreateInput {
  asset_id: string;
  performed_at: string;
  performed_by?: string | null;
  category: string;
  custom_category?: string | null;
  additional_categories?: string | null;
  description?: string | null;
  cost?: number | null;
  currency?: string;
  odometer_reading?: number | null;
  schedule_id?: string | null;
  oil_viscosity?: string | null;
  oil_formulation?: string | null;
  oil_meets_dexos?: boolean | null;
  filter_part_number?: string | null;
  fluid_type?: string | null;
  capacity?: string | null;
  brand?: string | null;
}

export type IntervalType = "time" | "usage" | "both";

export interface MaintenanceSchedule {
  id: string;
  household_id: string;
  asset_id: string;
  name: string;
  interval_type: IntervalType;
  interval_days: number | null;
  interval_usage_amount: number | null;
  usage_field: string | null;
  anchor_date: string | null;
  anchor_usage_value: number | null;
  active: boolean;
  dismissed_at: string | null;
  next_due_date: string | null;
  next_due_usage: number | null;
  is_overdue: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface MaintenanceScheduleCreateInput {
  asset_id: string;
  name: string;
  interval_type: IntervalType;
  interval_days?: number | null;
  interval_usage_amount?: number | null;
  usage_field?: string | null;
  anchor_date?: string | null;
  anchor_usage_value?: number | null;
}

export interface MaintenanceScheduleUpdateInput {
  name?: string;
  interval_days?: number | null;
  interval_usage_amount?: number | null;
  anchor_date?: string | null;
  anchor_usage_value?: number | null;
  active?: boolean | null;
  dismissed_at?: string | null;
}

export type StorageBackendType = "local_disk" | "s3";

export interface Attachment {
  id: string;
  household_id: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  storage_backend: StorageBackendType;
  sha256: string;
  thumbnail_storage_key: string | null;
  captured_at: string | null;
  /** False: kept on the server only; phones neither list nor download it. */
  sync_to_devices: boolean;
  version: number;
  created_at: string;
  updated_at: string;
  url: string;
}

export interface ApiTokenSummary {
  id: string;
  name: string;
  scopes: Record<string, unknown>;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  /** Set when a household owner or instance admin made this key for its
   * user (e.g. to pair a family member's phone); null for your own keys. */
  created_by_user_id?: string | null;
  created_by_name?: string | null;
}

export interface ApiTokenCreated extends ApiTokenSummary {
  token: string;
}

export type HouseholdRole = "owner" | "member";
export type InviteStatus = "pending" | "accepted" | "revoked" | "expired";

export interface Household {
  id: string;
  name: string;
  owner_user_id: string;
  settings: Record<string, unknown>;
  created_at: string;
  my_role: HouseholdRole;
  my_user_id: string;
}

/** GET /users/me: the signed-in user. */
export interface Me {
  user_id: string;
  /** "" for an app-only member added without an email address. */
  email: string;
  display_name: string;
  has_login: boolean;
}

export interface HouseholdMember {
  user_id: string;
  /** "" for an app-only member added without an email address. */
  email: string;
  display_name: string;
  role: HouseholdRole;
  joined_at: string;
  /** False for an app-only member: no web sign-in; the owner pairs their devices. */
  has_login: boolean;
}

export interface HouseholdInvite {
  id: string;
  invited_email: string;
  role: HouseholdRole;
  status: InviteStatus;
  token: string;
  created_at: string;
  expires_at: string;
}

/** What POST /households/invites returns: the invite, plus whether the
 *  backend actually managed to email the join link (false when SMTP isn't
 *  configured or the relay refused — the copy-the-link fallback still works
 *  either way). Not part of HouseholdInvite because the listing endpoint
 *  can't report it for invites created in the past. */
export interface CreatedHouseholdInvite extends HouseholdInvite {
  email_sent: boolean;
}

export interface InvitePreview {
  household_name: string;
  invited_email: string;
  role: HouseholdRole;
  status: InviteStatus;
  expires_at: string;
}

// Fuel Logs
export interface FuelLog {
  id: string;
  household_id: string;
  asset_id: string;
  performed_at: string;
  odometer_reading: number | null;
  // null = volume not recorded. Deliberately not 0, which would mean a real
  // zero-gallon fill-up and would be averaged into MPG.
  gallons: string | null;
  cost_per_gallon: string | null;
  /** Where the fill-up happened (apps only, rounded to ~110 m); decimal strings. */
  latitude?: string | null;
  longitude?: string | null;
  total_cost: string | null;
  currency: string;
  is_fill_up: boolean;
  mpg: string | null;
  octane: number | null;
  cetane: number | null;
  gas_brand: string | null;
  location: string | null;
  notes: string | null;
  additive: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface CreateFuelLogRequest {
  asset_id: string;
  performed_at: string;
  odometer_reading?: number | null;
  gallons?: string | null;
  cost_per_gallon?: string | null;
  total_cost?: string | null;
  currency?: string;
  is_fill_up?: boolean;
  mpg?: string | null;
  octane?: number | null;
  cetane?: number | null;
  gas_brand?: string | null;
  location?: string | null;
  notes?: string | null;
  additive?: string | null;
}

// Trip Logs
// purpose is a fixed set (business/personal/medical/charity/commute/other)
// plus free text, same pattern as maintenance record category/custom_category
// — see shared/src/commonMain/kotlin/com/wrinklebyte/domain/TripLogInput.kt
// in tendfida-mobile for where that set is defined.
export type TripPurpose = "business" | "personal" | "medical" | "charity" | "commute" | "other";

export interface TripLog {
  id: string;
  household_id: string;
  asset_id: string;
  performed_at: string;
  purpose: TripPurpose;
  custom_purpose: string | null;
  start_odometer: string | null;
  end_odometer: string;
  distance: string;
  notes: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface CreateTripLogRequest {
  asset_id: string;
  performed_at: string;
  purpose: TripPurpose;
  custom_purpose?: string | null;
  start_odometer?: string | null;
  end_odometer: string;
  distance: string;
  notes?: string | null;
}
