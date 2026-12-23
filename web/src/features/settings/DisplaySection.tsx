// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useAssetPhotosEnabled } from "./assetPhotosSetting";
import { useThemePreference, type ThemePreference } from "./themeSetting";
import { t } from "../../i18n/index.ts";

/** Per-device display preferences — theme ("skin choice") and the asset
 * profile-photo visibility toggle. Split out of the old single-page
 * ApiTokensPage as its own "Display" settings category. */
export function DisplaySection() {
  const [assetPhotosEnabled, setAssetPhotosEnabled] = useAssetPhotosEnabled();
  const [theme, setTheme] = useThemePreference();

  return (
    <section className="panel">
      <h2>{t("Display")}</h2>
      <label style={{ maxWidth: "200px", marginBottom: "16px" }}>
        {t("Theme")}
        <select value={theme} onChange={(e) => setTheme(e.target.value as ThemePreference)}>
          <option value="system">{t("Auto")}</option>
          <option value="light">{t("Light")}</option>
          <option value="dark">{t("Dark")}</option>
        </select>
      </label>
      <label className="check-label" style={{ marginBottom: 0 }}>
        <input type="checkbox" checked={assetPhotosEnabled} onChange={(e) => setAssetPhotosEnabled(e.target.checked)} />
        {t("Show asset profile photos")}
      </label>
    </section>
  );
}
