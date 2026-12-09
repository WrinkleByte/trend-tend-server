// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { FeatureModule } from "../../app/featureTypes";
import { HelpPage } from "./HelpPage";

export const helpFeature: FeatureModule = {
  id: "help",
  nav: { to: "/help", label: "Help & About", icon: "help", placement: "account" },
  routes: [{ path: "/help", element: <HelpPage /> }],
};
