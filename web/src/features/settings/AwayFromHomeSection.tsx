// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTailscaleStatus,
  removeTailscaleCredential,
  saveTailscaleCredential,
  type TailscaleStatus,
} from "../../api/tailscale";
import { StatusMessage } from "../../components/StatusMessage";
import { t } from "../../i18n/index.ts";
import { phoneTags, tagOwnersSnippet } from "../../lib/tailscale";

const ADMIN = "https://login.tailscale.com/admin";

/**
 * Away-from-home access (Vikunja #216): a guided setup that connects this
 * server to the household's own Tailscale network and saves the credential
 * that makes one-time join keys, so the phones' built-in Tailscale can sync
 * from anywhere. Instance admins only; renders null on a 403 like the other
 * Server sections.
 */
export function AwayFromHomeSection() {
  const queryClient = useQueryClient();
  const { data: status, isError } = useQuery({
    queryKey: ["tailscale-status"],
    queryFn: getTailscaleStatus,
    retry: false,
    // While the owner signs in on Tailscale's page, notice when it's done.
    refetchInterval: (q) => (q.state.data && q.state.data.state !== "connected" && q.state.data.state !== "off" ? 3000 : false),
  });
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
  const remove = useMutation({
    mutationFn: removeTailscaleCredential,
    onSuccess: (s) => queryClient.setQueryData(["tailscale-status"], s),
  });

  if (isError || !status) return null;

  return (
    <section className="panel">
      <span className="panel-eyebrow">{t("Instance admin")}</span>
      <h2>{t("Away-from-home access")}</h2>
      <p>
        {t("Lets your household’s phones sync from anywhere, not only at home, without opening a port on your router. It uses your own free Tailscale account: the phones have Tailscale built in, so nobody installs or signs in to anything on them.")}
      </p>
      {status.ready && (
        <StatusMessage variant="success">
          {t("Ready. On each phone (app 1.10 or later), turn on Settings → Sync & Household → Sync away from home.")}
        </StatusMessage>
      )}
      <AddOnStep status={status} />
      {status.state === "connected" && (
        <section className="settings-step">
          <h3>{t("2. Let this server add phones")}</h3>
          {status.credential_set ? (
            <>
              <p>{t("Saved. This server makes a one-time key for each phone that turns on Sync away from home.")}</p>
              <button type="button" className="secondary" disabled={remove.isPending} onClick={() => remove.mutate()}>
                {t("Remove credential")}
              </button>
            </>
          ) : (
            <CredentialForm
              tag={status.phone_tag}
              clientId={clientId}
              secret={secret}
              setClientId={setClientId}
              setSecret={setSecret}
              pending={save.isPending}
              onSave={() => save.mutate()}
            />
          )}
          {save.isError && <StatusMessage>{(save.error as Error).message}</StatusMessage>}
        </section>
      )}
      <p className="field-hint">
        {t("Privacy: your sync data travels encrypted end to end between your phones and this server. Tailscale’s coordination service sees only device names, addresses and when they connect. Tailscale’s diagnostic log upload is turned off. Tailscale is a trademark of Tailscale Inc., which isn’t affiliated with WrinkleByte.")}
      </p>
    </section>
  );
}

function AddOnStep({ status }: { status: TailscaleStatus }) {
  if (status.state === "off") {
    return (
      <section className="settings-step">
        <h3>{t("1. Turn on the Tailscale add-on")}</h3>
        <p>{t("Add this line to the .env file next to docker-compose.yml, then run docker compose up -d:")}</p>
        <pre className="code-block">COMPOSE_PROFILES=tailscale</pre>
      </section>
    );
  }
  if (status.state === "unreachable") {
    return (
      <section className="settings-step">
        <h3>{t("1. Turn on the Tailscale add-on")}</h3>
        <StatusMessage>{t("The Tailscale add-on isn’t answering. Check it with docker compose logs tailscale.")}</StatusMessage>
      </section>
    );
  }
  if (status.state === "connected") {
    return (
      <section className="settings-step">
        <h3>{t("1. Sign this server in to Tailscale")}</h3>
        <p>{t("Connected as {host}.", { host: status.tailnet_host ?? "" })}</p>
      </section>
    );
  }
  return (
    <section className="settings-step">
      <h3>{t("1. Sign this server in to Tailscale")}</h3>
      {status.auth_url ? (
        <>
          <p>{t("Sign in with any Google, Apple, Microsoft or GitHub account; a free Tailscale account is enough. This page moves on by itself once you’re done.")}</p>
          <a className="button" href={status.auth_url} target="_blank" rel="noreferrer">
            {t("Sign in to Tailscale")}
          </a>
        </>
      ) : (
        <p>{t("Waiting for Tailscale… If no sign-in link appears, restart the add-on with docker compose restart tailscale.")}</p>
      )}
    </section>
  );
}

function CredentialForm(props: {
  tag: string;
  clientId: string;
  secret: string;
  setClientId: (v: string) => void;
  setSecret: (v: string) => void;
  pending: boolean;
  onSave: () => void;
}) {
  return (
    <>
      <ol>
        <li>
          {t("In Tailscale’s admin page, open Access controls and add this to the policy file, then save:")}
          <pre className="code-block">{tagOwnersSnippet(props.tag)}</pre>
        </li>
        <li>
          {t("Open Settings → Trust credentials → Credential → OAuth. Give Auth Keys “Write”, select only the tag {tag}, and generate the credential.", { tag: phoneTags(props.tag).join(", ") })}
        </li>
        <li>{t("Paste the client ID and secret here. The secret is kept on this server and never shown again.")}</li>
      </ol>
      <a href={ADMIN} target="_blank" rel="noreferrer">
        {t("Open Tailscale’s admin page")}
      </a>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          props.onSave();
        }}
      >
        <label>
          {t("Client ID")}
          <input value={props.clientId} onChange={(e) => props.setClientId(e.target.value)} autoComplete="off" required />
        </label>
        <label>
          {t("Client secret")}
          <input type="password" value={props.secret} onChange={(e) => props.setSecret(e.target.value)} autoComplete="off" required />
        </label>
        <button type="submit" disabled={props.pending}>
          {props.pending ? t("Checking with Tailscale…") : t("Save")}
        </button>
      </form>
    </>
  );
}
