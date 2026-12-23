// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT, passwordPolicyError, register } from "../../api/auth";
import { ApiError } from "../../api/client";
import { useAuthStore } from "../../auth/authStore";
import { StatusMessage } from "../../components/StatusMessage";
import { useSetupStatus } from "./useSetupStatus";
import { t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";

export function RegisterPage() {
  const { data: setupStatus } = useSetupStatus();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [householdName, setHouseholdName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const setAccessToken = useAuthStore((s) => s.setAccessToken);
  const navigate = useNavigate();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const tokens = await register({
        email,
        password,
        display_name: displayName,
        household_name: householdName,
      });
      setAccessToken(tokens.access_token);
      navigate("/");
    } catch (err) {
      setError(
        passwordPolicyError(err) ??
          (err instanceof ApiError && err.status === 409
            ? t("That email is already registered.")
            : err instanceof ApiError && err.status === 403
              ? t("This instance isn't accepting new signups. Ask a household owner to invite you.")
              : t("Something went wrong.")),
      );
    } finally {
      setSubmitting(false);
    }
  }

  // Someone can still reach /register by typing the URL after an admin closed
  // signups. Say so plainly instead of showing a form whose only possible
  // outcome is a 403.
  if (setupStatus && !setupStatus.allow_self_registration) {
    return (
      <div className="auth-page">
        <div className="auth-form">
          <h1>{t("Registration is closed")}</h1>
          <p>
            {t("This instance isn’t accepting new signups. If someone has invited you to their household, open the invite link they sent you.")}
          </p>
          <p>
            <Link to="/login">{t("Back to log in")}</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="auth-form" onSubmit={handleSubmit}>
        <h1>{t("Create your household")}</h1>
        {error && <StatusMessage>{error}</StatusMessage>}
        <label>
          {t("Your name")}
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
        </label>
        <label>
          {t("Household name")}
          <input
            placeholder={t("e.g. The Smith Family")}
            value={householdName}
            onChange={(e) => setHouseholdName(e.target.value)}
            required
          />
        </label>
        <label>
          {t("Email")}
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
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
        <button type="submit" disabled={submitting}>
          {submitting ? t("Creating…") : t("Create account")}
        </button>
        <p>
          {tr("Already have an account? {link}", { link: <Link to="/login">{t("Log in")}</Link> })}
        </p>
      </form>
    </div>
  );
}
