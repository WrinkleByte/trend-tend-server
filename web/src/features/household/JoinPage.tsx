// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT, passwordPolicyError, register } from "../../api/auth";
import { ApiError } from "../../api/client";
import { acceptInvite, previewInvite } from "../../api/households";
import { isAuthenticated, useAuthStore } from "../../auth/authStore";
import { StatusMessage } from "../../components/StatusMessage";
import { t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";

const STATUS_MESSAGES: Record<string, string> = {
  accepted: t("This invite has already been used."),
  revoked: t("This invite has been revoked."),
  expired: t("This invite has expired."),
};

export function JoinPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();
  const setAccessToken = useAuthStore((s) => s.setAccessToken);

  const {
    data: preview,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["invite-preview", token],
    queryFn: () => previewInvite(token!),
    enabled: !!token,
    retry: false,
  });

  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const acceptMutation = useMutation({
    mutationFn: () => acceptInvite(token!),
    onSuccess: (tokens) => {
      setAccessToken(tokens.access_token);
      navigate("/");
    },
    onError: () => setError(t("Couldn't accept this invite — it may no longer be valid.")),
  });

  const registerMutation = useMutation({
    mutationFn: () =>
      register({ email: preview!.invited_email, password, display_name: displayName, invite_token: token! }),
    onSuccess: (tokens) => {
      setAccessToken(tokens.access_token);
      navigate("/");
    },
    onError: (err) =>
      setError(
        passwordPolicyError(err) ??
          (err instanceof ApiError && err.status === 409
            ? t("That email is already registered — log in instead.")
            : t("Something went wrong.")),
      ),
  });

  function handleRegisterSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    registerMutation.mutate();
  }

  if (!token) {
    return (
      <div className="auth-page">
        <p>{t("This link is missing an invite token.")}</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="auth-page">
        <p>{t("Loading invite…")}</p>
      </div>
    );
  }

  if (isError || !preview) {
    return (
      <div className="auth-page">
        <p>{t("This invite link isn’t valid.")}</p>
      </div>
    );
  }

  if (preview.status !== "pending") {
    return (
      <div className="auth-page">
        <p>{STATUS_MESSAGES[preview.status] ?? t("This invite is no longer valid.")}</p>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-form">
        <h1>{t("Join {household}", { household: preview.household_name })}</h1>
        <p>
          {tr("You’ve been invited to join as {role}, using {email}.", {
            role: <strong>{preview.role === "owner" ? t("an owner") : t("a member")}</strong>,
            email: <strong>{preview.invited_email}</strong>,
          })}
        </p>
        {error && <StatusMessage>{error}</StatusMessage>}

        {isAuthenticated() ? (
          <button type="button" disabled={acceptMutation.isPending} onClick={() => acceptMutation.mutate()}>
            {t("Accept invite")}
          </button>
        ) : (
          <form onSubmit={handleRegisterSubmit}>
            <label>
              {t("Your name")}
              <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
            </label>
            <label>
              {t("Password")}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={MIN_PASSWORD_LENGTH}
                required
              />
              <small className="field-hint">{PASSWORD_HINT}</small>
            </label>
            <button type="submit" disabled={registerMutation.isPending}>
              {t("Create account & join")}
            </button>
            <p>
              {tr("Already have an account? {link}, then this page will let you accept the invite.", {
                link: <Link to={`/login?next=${encodeURIComponent(`/join?token=${token}`)}`}>{t("Log in")}</Link>,
              })}
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
