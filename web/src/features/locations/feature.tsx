// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { FeatureModule } from "../../app/featureTypes";
import { t } from "../../i18n/index.ts";
import { LocationsPage } from "./LocationsPage";

export const locationsFeature: FeatureModule = {
  id: "locations",
  webFeature: "locations",
  nav: { to: "/locations", label: t("Locations"), icon: "locations", placement: "primary" },
  routes: [{ path: "/locations", element: <LocationsPage /> }],
};
