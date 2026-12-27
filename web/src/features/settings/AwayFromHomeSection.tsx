// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTailscaleStatus,
  quickSetupTailscale,
  saveTailscaleCredential,
  turnOffTailscale,
  type QuickSetupResult,
  type TailscaleStatus,
} from "../../api/tailscale";
import { StatusMessage } from "../../components/StatusMessage";
import { t } from "../../i18n/index.ts";
import { TAILSCALE_PAGES, tagOwnersSnippet, tailscaleTags, trendTendPolicy } from "../../lib/tailscale";

/**
 * Away-from-home access (Vikunja #216). Tailscale is built into the server and
 * the apps; this walks the owner through the only part that happens on
 * Tailscale's side (an account, the access policy, a credential), then the
 * server joins the household's tailnet by itself. Instance admins only;
 * renders null on a 403 like the other Server sections.
 */
export function AwayFromHomeSection() {
  const queryClient = useQueryClient();
  const { data: status, isError } = useQuery({
    queryKey: ["tailscale-status"],
    queryFn: getTailscaleStatus,
    retry: false,
    // While the server joins, notice when it's done.
    refetchInterval: (q) => (q.state.data?.state === "starting" ? 2000 : false),
  });
  const turnOff = useMutation({
    mutationFn: turnOffTailscale,
    onSuccess: (s) => queryClient.setQueryData(["tailscale-status"], s),
  });

  if (isError || !status) return null;

  return (
    <section className="panel">
      <span className="panel-eyebrow">{t("Instance admin")}</span>
      <h2>{t("Away-from-home access")}</h2>
      <p>
        {t("Lets your household’s phones sync from anywhere, not only at home, without opening a port on your router. It uses your own free Tailscale account. Tailscale is built into this server and into the apps, so there’s nothing to install, and nobody signs in to anything on the phones.")}
      </p>
      {status.state === "unavailable" ? (
        <StatusMessage>
          {t("This setup doesn’t include Tailscale. Run the Trend & Tend server image (trend-tend-server) to use away-from-home access.")}
        </StatusMessage>
      ) : status.ready ? (
        <Connected status={status} pending={turnOff.isPending} onTurnOff={() => turnOff.mutate()} />
      ) : status.state === "starting" ? (
        <p role="status" className="setup-progress">
          {t("Connecting this server to your Tailscale… This takes a few seconds.")}
        </p>
      ) : (
        <Walkthrough status={status} />
      )}
      <p className="field-hint">
        {t("Privacy: your sync data travels encrypted end to end between your phones and this server. Tailscale’s coordination service sees only device names, addresses and when they connect. Tailscale’s diagnostic log upload is turned off. Until you turn this on, the server doesn’t contact Tailscale at all. Tailscale is a trademark of Tailscale Inc., which isn’t affiliated with WrinkleByte.")}
      </p>
    </section>
  );
}

const QUICK_RESULT = ["tailscale-quick-result"];

function Connected({ status, pending, onTurnOff }: { status: TailscaleStatus; pending: boolean; onTurnOff: () => void }) {
  const quick = useQueryClient().getQueryData<QuickSetupResult["policy_change"]>(QUICK_RESULT);
  return (
    <>
      {quick && <StatusMessage variant="success">{quickSummary(quick)}</StatusMessage>}
      <StatusMessage variant="success">
        {t("Ready. This server is on your Tailscale as {host}. On each phone (app 1.10 or later), turn on Settings → Sync & Household → Sync Away from Home.", {
          host: status.tailnet_host ?? "",
        })}
      </StatusMessage>
      <p className="field-hint">{t("Each phone gets its own one-time key from this server, so the first time has to be at home: tap Sync Now once (the switch appears after the phone has synced with this server), then turn the switch on. From then on it syncs from anywhere. A phone that used a different Tailscale account before: turn the switch off and on again, at home.")}</p>
      <p>
        <a href={TAILSCALE_PAGES.machines} target="_blank" rel="noreferrer">
          {t("See your devices on Tailscale")}
        </a>
      </p>
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() => {
          if (window.confirm(t("Turn off away-from-home access? This server disconnects from your Tailscale, and phones sync only at home again until you turn it back on. It stays listed, offline, in Tailscale’s admin page until you remove it there."))) onTurnOff();
        }}
      >
        {t("Turn off")}
      </button>
    </>
  );
}

function quickSummary(change: QuickSetupResult["policy_change"]): string {
  if (change === "replaced") return t("Done: your access policy was replaced with the Trend & Tend one, and a credential for this server was created. You can revoke the access token in Keys now.");
  if (change === "added") return t("Done: Trend & Tend’s tag was added to your access policy, and a credential for this server was created. You can revoke the access token in Keys now.");
  return t("Done: your access policy already had Trend & Tend’s tag, and a credential for this server was created. You can revoke the access token in Keys now.");
}

function Walkthrough({ status }: { status: TailscaleStatus }) {
  const [mode, setMode] = useState<"automatic" | "manual">("automatic");
  return (
    <>
      {status.state === "error" && (
        <StatusMessage>
          {t("This server couldn’t join your Tailscale: {reason}. Check the steps below and connect again.", { reason: status.error ?? "" })}
        </StatusMessage>
      )}
      <p>{t("Choose how to set it up. Each button opens the right page on Tailscale’s website in a new tab.")}</p>
      <div className="setup-modes" role="radiogroup">
        <label className={mode === "automatic" ? "setup-mode selected" : "setup-mode"}>
          <input type="radio" name="tailscale-setup-mode" checked={mode === "automatic"} onChange={() => setMode("automatic")} />
          <strong>{t("Automatic (recommended)")}</strong>
          <span>{t("Paste one access token and this server does the rest. About a minute.")}</span>
        </label>
        <label className={mode === "manual" ? "setup-mode selected" : "setup-mode"}>
          <input type="radio" name="tailscale-setup-mode" checked={mode === "manual"} onChange={() => setMode("manual")} />
          <strong>{t("Manual")}</strong>
          <span>{t("Create the access policy and credential yourself, if you’d rather not give this server an access token, even briefly.")}</span>
        </label>
      </div>

      <section className="settings-step">
        <h3>{t("1. Create a free Tailscale account")}</h3>
        <p>{t("Sign up with a Google, Apple, Microsoft or GitHub account. An account just for Trend & Tend is simplest and safest; an account you already use works too.")}</p>
        <a className="button" href={TAILSCALE_PAGES.signUp} target="_blank" rel="noreferrer">
          {t("Create a Tailscale account")}
        </a>
      </section>

      {mode === "automatic" ? <AutomaticSteps /> : <ManualSteps status={status} />}
    </>
  );
}

function AutomaticSteps() {
  const queryClient = useQueryClient();
  const [onlyTrendTend, setOnlyTrendTend] = useState(true);
  const [token, setToken] = useState("");
  const run = useMutation({
    mutationFn: () => quickSetupTailscale(token, onlyTrendTend),
    onSuccess: (s) => {
      setToken("");
      queryClient.setQueryData(QUICK_RESULT, s.policy_change);
      queryClient.setQueryData(["tailscale-status"], s);
    },
  });
  return (
    <>
      <section className="settings-step">
        <h3>{t("2. Create an access token")}</h3>
        <p>{t("Open Keys. Under “API access tokens”, click Generate access token, set it to expire after 1 day, and click Generate. Copy the token, which starts with “tskey-api-”: Tailscale shows it only once. Not “Generate auth key”: an auth key can only add one device, so it can’t set this up.")}</p>
        <a className="button secondary" href={TAILSCALE_PAGES.keys} target="_blank" rel="noreferrer">
          {t("Open Keys")}
        </a>
      </section>

      <section className="settings-step">
        <h3>{t("3. Let this server finish")}</h3>
        <div className="choice-row" role="radiogroup">
          <label className="check-label">
            <input type="radio" name="tailscale-quick-account" checked={onlyTrendTend} onChange={() => setOnlyTrendTend(true)} />
            {t("This Tailscale account is just for Trend & Tend")}
          </label>
          <label className="check-label">
            <input type="radio" name="tailscale-quick-account" checked={!onlyTrendTend} onChange={() => setOnlyTrendTend(false)} />
            {t("I use it for other things too")}
          </label>
        </div>
        <p>
          {onlyTrendTend
            ? t("This server replaces your access policy so phones can reach its sync service and nothing else.")
            : t("This server only adds Trend & Tend’s tag to your access policy. Nothing else in it changes.")}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate();
          }}
        >
          <label>
            {t("Access token")}
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" required />
          </label>
          <p className="field-hint">{t("Used once to set things up, then forgotten: it isn’t stored. You can revoke it in Keys afterwards.")}</p>
          <button type="submit" disabled={run.isPending}>
            {run.isPending ? t("Setting up…") : t("Set up")}
          </button>
        </form>
        {run.isError && <StatusMessage>{(run.error as Error).message}</StatusMessage>}
      </section>
    </>
  );
}

function ManualSteps({ status }: { status: TailscaleStatus }) {
  const queryClient = useQueryClient();
  const [onlyTrendTend, setOnlyTrendTend] = useState(true);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const save = useMutation({
    mutationFn: () => saveTailscaleCredential(clientId, secret),
    onSuccess: (s) => {
      queryClient.setQueryData(["tailscale-status"], s);
      setClientId("");
      setSecret("");
    },
  });
  const tags = tailscaleTags(status.tags);
  const policy = onlyTrendTend ? trendTendPolicy(status.tags) : tagOwnersSnippet(status.tags);

  return (
    <>
      <section className="settings-step">
        <h3>{t("2. Set who can reach what")}</h3>
        <div className="choice-row" role="radiogroup">
          <label className="check-label">
            <input type="radio" name="tailscale-account" checked={onlyTrendTend} onChange={() => setOnlyTrendTend(true)} />
            {t("This Tailscale account is just for Trend & Tend")}
          </label>
          <label className="check-label">
            <input type="radio" name="tailscale-account" checked={!onlyTrendTend} onChange={() => setOnlyTrendTend(false)} />
            {t("I use it for other things too")}
          </label>
        </div>
        <p>
          {onlyTrendTend
            ? t("Open Access controls, select everything in the editor, replace it with this, and click Save. Phones can then reach this server’s sync service and nothing else.")
            : t("Open Access controls and paste this on a new line right after the first “{”, then click Save. If your policy already has a “tagOwners” section, add the tag inside it instead.")}
        </p>
        <pre className="code-block">{policy}</pre>
        <div className="button-row">
          <CopyButton text={policy} />
          <a className="button secondary" href={TAILSCALE_PAGES.accessControls} target="_blank" rel="noreferrer">
            {t("Open Access controls")}
          </a>
        </div>
      </section>

      <section className="settings-step">
        <h3>{t("3. Create a credential for this server")}</h3>
        <p>{t("Open Trust credentials, click Credential, and choose:")}</p>
        <dl className="setup-choices">
          <dt>{t("Type")}</dt>
          <dd>OAuth</dd>
          <dt>{t("Scopes")}</dt>
          <dd>{t("Auth Keys: Write (nothing else)")}</dd>
          <dt>{t("Tags")}</dt>
          <dd>{tags.join(", ")}</dd>
        </dl>
        <p>{t("Then Generate credential, and copy the client ID and the client secret into the boxes below. Tailscale shows the secret only once.")}</p>
        <a className="button secondary" href={TAILSCALE_PAGES.trustCredentials} target="_blank" rel="noreferrer">
          {t("Open Trust credentials")}
        </a>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label>
            {t("Client ID")}
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" required />
          </label>
          <label>
            {t("Client secret")}
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" required />
          </label>
          <p className="field-hint">{t("The secret is stored encrypted on this server and never shown again. It can only add devices to your Tailscale.")}</p>
          <button type="submit" disabled={save.isPending}>
            {save.isPending ? t("Checking with Tailscale…") : t("Connect")}
          </button>
        </form>
        {save.isError && <StatusMessage>{(save.error as Error).message}</StatusMessage>}
      </section>
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard blocked (plain-HTTP page): the text is selectable above.
        }
      }}
    >
      {copied ? t("Copied") : t("Copy")}
    </button>
  );
}
