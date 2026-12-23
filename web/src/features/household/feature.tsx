// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { FeatureModule } from "../../app/featureTypes";
import { HouseholdPage } from "./HouseholdPage";
import { t } from "../../i18n/index.ts";

export const householdFeature: FeatureModule = {
  id: "household",
  nav: { to: "/household", label: t("Household"), icon: "household", placement: "primary" },
  routes: [{ path: "/household", element: <HouseholdPage /> }],
};
