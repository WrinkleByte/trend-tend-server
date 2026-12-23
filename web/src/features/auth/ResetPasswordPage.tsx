// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT, passwordPolicyError, resetPassword } from "../../api/auth";
import { ApiError } from "../../api/client";
import { StatusMessage } from "../../components/StatusMessage";
import { t } from "../../i18n/index.ts";

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => resetPassword(token!, password),
    onSuccess: () => navigate("/login"),
    onError: (err) =>
      setError(
        passwordPolicyError(err) ??
          (err instanceof ApiError && err.status === 400
            ? t("This reset link is invalid or has expired — request a new one.")
            : t("Something went wrong.")),
      ),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    mutation.mutate();
  }

  if (!token) {
    return (
      <div className="auth-page">
        <div className="auth-form">
          <h1>{t("Reset password")}</h1>
          <p>{t("This link is missing a reset token.")}</p>
          <p>
            <Link to="/forgot-password">{t("Request a new link")}</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="auth-form" onSubmit={handleSubmit}>
        <h1>{t("Choose a new password")}</h1>
        {error && (
          <StatusMessage>
            {error} <Link to="/forgot-password">{t("Request a new link")}</Link>
          </StatusMessage>
        )}
        <label>
          {t("New password")}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={MIN_PASSWORD_LENGTH}
            required
          />
          <small className="field-hint">{PASSWORD_HINT}</small>
        </label>
        <button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : t("Reset password")}
        </button>
      </form>
    </div>
  );
}
