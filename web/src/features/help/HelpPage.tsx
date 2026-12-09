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

const APP_STORE = "https://apps.apple.com/app/id6833708243";
const GOOGLE_PLAY = "https://play.google.com/store/apps/details?id=com.wrinklebyte.android";
const SITE = "https://wrinklebyte.com";
const SOURCE = "https://github.com/WrinkleByte/trend-tend-server";

function formatDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/** Help & About: the apps, where to get help, this server's version and what changed. */
export function HelpPage() {
  const { data: meta, isError } = useQuery({ queryKey: ["server-meta"], queryFn: getServerMeta, staleTime: 5 * 60_000 });

  return (
    <div className="help-page">
      <PageHeader title="Help & About" />

      <section className="panel">
        <h2>Get the app</h2>
        <p>
          Trend &amp; Tend for iPhone, iPad and Android works offline on its own, and syncs with this server when
          you pair it. To pair a phone, create a pairing code in <Link to="/settings">Settings</Link>.
        </p>
        <div className="help-badges">
          <a className="store-badge" href={APP_STORE} target="_blank" rel="noopener noreferrer">
            <img src={appStoreBadge} alt="Download on the App Store" width={150} height={50} />
          </a>
          <a className="store-badge" href={GOOGLE_PLAY} target="_blank" rel="noopener noreferrer">
            <img className="google-play" src={googlePlayBadge} alt="Get it on Google Play" width={194} height={75} />
          </a>
        </div>
      </section>

      <section className="panel">
        <h2>Help</h2>
        <ul className="help-links">
          <li>
            <a href={`${SITE}/help.html#faq`} target="_blank" rel="noopener noreferrer">Frequently asked questions</a>
          </li>
          <li>
            <a href={`${SITE}/help.html`} target="_blank" rel="noopener noreferrer">Help with the apps and your account</a>
          </li>
          <li>
            <a href="mailto:support@wrinklebyte.com">Email support@wrinklebyte.com</a>
          </li>
          <li>
            <a href={`${SOURCE}/issues`} target="_blank" rel="noopener noreferrer">Report a bug or ask for a feature</a>
          </li>
        </ul>
      </section>

      <section className="panel">
        <h2>About</h2>
        <dl className="help-about">
          <dt>Server version</dt>
          <dd data-testid="server-version">{meta ? meta.server_version : isError ? "Unavailable" : "…"}</dd>
          <dt>Source code</dt>
          <dd>
            <a href={SOURCE} target="_blank" rel="noopener noreferrer">github.com/WrinkleByte/trend-tend-server</a>{" "}
            (AGPL-3.0)
          </dd>
          <dt>Legal</dt>
          <dd>
            <a href={`${SITE}/legal/privacy-policy.html`} target="_blank" rel="noopener noreferrer">Privacy policy</a>
            {" · "}
            <a href={`${SITE}/legal/terms-of-service.html`} target="_blank" rel="noopener noreferrer">Terms of service</a>
          </dd>
        </dl>
        <p className="help-note">
          This server is run by whoever set it up, not by WrinkleByte: your data stays on it, and WrinkleByte
          receives none of it.
        </p>
      </section>

      <section className="panel">
        <h2>What&rsquo;s new</h2>
        <ol className="help-changelog">
          {CHANGELOG.map((release) => (
            <li key={release.version}>
              <div className="help-release-head">
                <strong>{release.version}</strong>
                <span>{formatDate(release.date)}</span>
              </div>
              <p>{release.summary}</p>
              <a href={releaseNotesUrl(release.version)} target="_blank" rel="noopener noreferrer">
                Release notes
              </a>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
