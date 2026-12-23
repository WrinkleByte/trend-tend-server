// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { FeatureModule } from "../../app/featureTypes";
import { HelpPage } from "./HelpPage";
import { t } from "../../i18n/index.ts";

export const helpFeature: FeatureModule = {
  id: "help",
  nav: { to: "/help", label: t("Help & About"), icon: "help", placement: "account" },
  routes: [{ path: "/help", element: <HelpPage /> }],
};
