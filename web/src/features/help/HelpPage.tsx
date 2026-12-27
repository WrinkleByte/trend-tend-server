// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { getServerMeta } from "../../api/meta";
import appStoreBadge from "../../assets/badges/app-store-badge.svg";
import googlePlayBadge from "../../assets/badges/google-play-badge.png";
import { PageHeader } from "../../components/ui/PageHeader";
import { CHANGELOG, releaseNotesUrl } from "./changelog";
import "./help.css";
import { locale, t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";

const APP_STORE = "https://apps.apple.com/app/id6833708243";
const GOOGLE_PLAY = "https://play.google.com/store/apps/details?id=com.wrinklebyte.android";
const SITE = "https://wrinklebyte.com";
const SOURCE = "https://github.com/WrinkleByte/trend-tend-server";

function formatDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(locale(), { year: "numeric", month: "long", day: "numeric" });
}

/** Help & About: the apps, where to get help, this server's version and what changed. */
export function HelpPage() {
  const { data: meta, isError } = useQuery({ queryKey: ["server-meta"], queryFn: getServerMeta, staleTime: 5 * 60_000 });

  return (
    <div className="help-page">
      <PageHeader title={t("Help & About")} />

      <section className="panel">
        <h2>{t("Get the app")}</h2>
        <p>
          {tr("Trend & Tend for iPhone, iPad and Android works offline on its own, and syncs with this server when you pair it. To pair a phone, create a pairing code in {settings}.", {
            settings: <Link to="/settings">{t("Settings")}</Link>,
          })}
        </p>
        <div className="help-badges">
          <a className="store-badge" href={APP_STORE} target="_blank" rel="noopener noreferrer">
            <img src={appStoreBadge} alt={t("Download on the App Store")} width={150} height={50} />
          </a>
          <a className="store-badge" href={GOOGLE_PLAY} target="_blank" rel="noopener noreferrer">
            <img className="google-play" src={googlePlayBadge} alt={t("Get it on Google Play")} width={194} height={75} />
          </a>
        </div>
      </section>

      <section className="panel">
        <h2>{t("Sync away from home")}</h2>
        <p>
          {tr("Phones can sync with this server from anywhere, through your household’s own Tailscale account, with nothing to install on them. Set it up once in {setup}, then on each phone (app 1.10 or later) turn on Settings → Sync & Household → Sync Away from Home, at home the first time. A phone that turns the switch off, or uninstalls the app, stays listed (offline) in your Tailscale admin page until you remove it there.", {
            setup: <Link to="/settings/away-from-home">{t("Settings → Away-from-home access")}</Link>,
          })}
        </p>
      </section>

      <section className="panel">
        <h2>{t("Help")}</h2>
        <ul className="help-links">
          <li>
            <a href={`${SITE}/help.html#faq`} target="_blank" rel="noopener noreferrer">{t("Frequently asked questions")}</a>
          </li>
          <li>
            <a href={`${SITE}/help.html`} target="_blank" rel="noopener noreferrer">{t("Help with the apps and your account")}</a>
          </li>
          <li>
            <a href="mailto:support@wrinklebyte.com">{t("Email support@wrinklebyte.com")}</a>
          </li>
          <li>
            <a href={`${SOURCE}/issues`} target="_blank" rel="noopener noreferrer">{t("Report a bug or ask for a feature")}</a>
          </li>
        </ul>
      </section>

      <section className="panel">
        <h2>{t("About")}</h2>
        <dl className="help-about">
          <dt>{t("Server version")}</dt>
          <dd data-testid="server-version">{meta ? meta.server_version : isError ? t("Unavailable") : "…"}</dd>
          <dt>{t("Source code")}</dt>
          <dd>
            <a href={SOURCE} target="_blank" rel="noopener noreferrer">github.com/WrinkleByte/trend-tend-server</a>{" "}
            (AGPL-3.0)
          </dd>
          <dt>{t("Legal")}</dt>
          <dd>
            <a href={`${SITE}/legal/privacy-policy.html`} target="_blank" rel="noopener noreferrer">{t("Privacy policy")}</a>
            {" · "}
            <a href={`${SITE}/legal/terms-of-service.html`} target="_blank" rel="noopener noreferrer">{t("Terms of service")}</a>
          </dd>
        </dl>
        <p className="help-note">
          {t("This server is run by whoever set it up, not by WrinkleByte: your data stays on it, and WrinkleByte receives none of it.")}
        </p>
      </section>

      <section className="panel">
        <h2>{t("What’s new")}</h2>
        <ol className="help-changelog">
          {CHANGELOG.map((release) => (
            <li key={release.version}>
              <div className="help-release-head">
                <strong>{release.version}</strong>
                <span>{formatDate(release.date)}</span>
              </div>
              <p>{release.summary}</p>
              <a href={releaseNotesUrl(release.version)} target="_blank" rel="noopener noreferrer">
                {t("Release notes")}
              </a>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
