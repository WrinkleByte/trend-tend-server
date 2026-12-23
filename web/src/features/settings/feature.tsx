// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { FeatureModule } from "../../app/featureTypes";
import { SettingsPage } from "./SettingsPage";
import { t } from "../../i18n/index.ts";

export const settingsFeature: FeatureModule = {
  id: "settings",
  nav: { to: "/settings", label: t("Settings"), icon: "settings", placement: "account" },
  routes: [
    { path: "/settings", element: <SettingsPage /> },
    { path: "/settings/:section", element: <SettingsPage /> },
  ],
};
