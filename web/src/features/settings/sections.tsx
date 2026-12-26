// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode } from "react";
import { AdminHouseholdsSection } from "./AdminHouseholdsSection";
import { ApiTokensPage } from "./ApiTokensPage";
import { AwayFromHomeSection } from "./AwayFromHomeSection";
import { DangerZoneSection } from "./DangerZoneSection";
import { DisplaySection } from "./DisplaySection";
import { InstanceSettingsSection } from "./InstanceSettingsSection";
import { RegionalSection } from "./RegionalSection";
import { RegistrationSection } from "./RegistrationSection";
import { UserManagementSection } from "./UserManagementSection";
import { t } from "../../i18n/index.ts";

export interface SettingsSection {
  /** The address: /settings/<id>. */
  id: string;
  label: string;
  element: ReactNode;
}

export interface SettingsGroup {
  label: string;
  /** Shown only to people who administer this server. */
  adminOnly?: boolean;
  sections: SettingsSection[];
}

/** Settings, grouped by who they're for. To add a settings page, add an
 * entry here: the sidebar, the address and the admin gating follow. */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    label: t("You"),
    sections: [
      { id: "devices", label: t("Phones & devices"), element: <ApiTokensPage /> },
      { id: "display", label: t("Display"), element: <DisplaySection /> },
      { id: "regional", label: t("Regional"), element: <RegionalSection /> },
    ],
  },
  {
    label: t("Household"),
    sections: [{ id: "danger-zone", label: t("Delete data"), element: <DangerZoneSection /> }],
  },
  {
    label: t("Server"),
    adminOnly: true,
    sections: [
      { id: "email", label: t("Email (SMTP)"), element: <InstanceSettingsSection /> },
      { id: "registration", label: "Sign-ups", element: <RegistrationSection /> },
      { id: "away-from-home", label: t("Away-from-home access"), element: <AwayFromHomeSection /> },
      { id: "households", label: t("Households"), element: <AdminHouseholdsSection /> },
      { id: "users", label: t("Users"), element: <UserManagementSection /> },
    ],
  },
];

export const DEFAULT_SETTINGS_SECTION = "devices";
