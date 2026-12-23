// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { deleteHousehold, getCurrentHousehold, wipeHouseholdData } from "../../api/households";
import { logout } from "../../api/client";
import { StatusMessage } from "../../components/StatusMessage";
import { t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";

/** Owner-only "wipe all data" / "delete household" -- moved here from
 * HouseholdPage.tsx (Vikunja #105) so these two irreversible, easy-to-fat-
 * finger actions live in their own dedicated Settings category instead of
 * at the bottom of the regular household page, mirroring the same
 * consolidation the mobile apps' HouseholdDangerZoneView/Screen already
 * do. Self-hides for a non-owner exactly like it did on HouseholdPage,
 * same pattern InstanceSettingsSection uses for its own 403 case. */
export function DangerZoneSection() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const clearAuth = () => void logout();
  const { data: household } = useQuery({ queryKey: ["household"], queryFn: getCurrentHousehold });
  const isOwner = household?.my_role === "owner";

  const [confirmDeleteText, setConfirmDeleteText] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmWipeText, setConfirmWipeText] = useState("");
  const [wipeAcknowledged, setWipeAcknowledged] = useState(false);
  const [confirmingWipe, setConfirmingWipe] = useState(false);
  const [wiped, setWiped] = useState(false);

  const deleteHouseholdMutation = useMutation({
    mutationFn: () => deleteHousehold(),
    onSuccess: () => {
      // Every member's session for this household is invalid the moment
      // it's gone, including the owner's who just deleted it — there's no
      // "switch to another household" here, just a clean logout. Anyone
      // with a membership elsewhere just logs back in normally.
      clearAuth();
      navigate("/login");
    },
  });

  const wipeHouseholdMutation = useMutation({
    mutationFn: () => wipeHouseholdData(),
    onSuccess: () => {
      // Unlike delete, the session and household survive — just refetch
      // everything asset-scoped so stale cached data doesn't linger on
      // whatever page the owner navigates to next. The 1-element key
      // prefixes below partial-match every per-asset-scoped query
      // regardless of asset id, same pattern ImportPage's restore-invalidation
      // already relies on.
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      queryClient.invalidateQueries({ queryKey: ["maintenance-records"] });
      queryClient.invalidateQueries({ queryKey: ["maintenance-schedules"] });
      queryClient.invalidateQueries({ queryKey: ["trip-logs"] });
      queryClient.invalidateQueries({ queryKey: ["fuel-logs"] });
      setConfirmingWipe(false);
      setConfirmWipeText("");
      setWipeAcknowledged(false);
      setWiped(true);
    },
  });

  if (!isOwner || !household) {
    return <p>{t("Only the household owner can wipe data or delete the household.")}</p>;
  }

  return (
    <section className="panel panel-danger">
      <h2>{t("Danger zone")}</h2>
      <p style={{ opacity: 0.75 }}>
        {tr("These actions affect {household} on the server — every device and member synced to it, not just this browser.", {
          household: <strong>{household.name}</strong>,
        })}
      </p>

      <h3>{t("Wipe all data")}</h3>
      {wiped && !confirmingWipe && (
        <p className="notice notice-success">
          {t("All data has been wiped. {household} still exists — assets, logs, and records just start empty again.", {
            household: household.name,
          })}
        </p>
      )}
      {!confirmingWipe ? (
        <button type="button" className="danger" onClick={() => setConfirmingWipe(true)}>
          {t("Wipe all data")}
        </button>
      ) : (
        <div className="notice notice-error">
          <p>
            {tr("This permanently deletes every asset, service record, schedule, fuel log, trip log, and photo in {household}. The household itself, its members, and their logins are {not} affected — this is for starting over, not leaving. This cannot be undone.", {
              household: <strong>{household.name}</strong>,
              not: <strong>{t("not")}</strong>,
            })}
          </p>
          <label style={{ marginTop: "12px" }}>
            {tr("Type {name} to confirm", { name: <strong>{household.name}</strong> })}
            <input value={confirmWipeText} onChange={(e) => setConfirmWipeText(e.target.value)} />
          </label>
          <label className="check-label" style={{ marginTop: "12px" }}>
            <input
              type="checkbox"
              checked={wipeAcknowledged}
              onChange={(e) => setWipeAcknowledged(e.target.checked)}
            />
            {t("I understand every asset and record will be permanently deleted and this cannot be undone")}
          </label>
          {wipeHouseholdMutation.isError && <StatusMessage>{t("Something went wrong — no data was wiped.")}</StatusMessage>}
          <div className="form-actions" style={{ marginTop: "12px" }}>
            <button
              type="button"
              className="danger"
              disabled={confirmWipeText !== household.name || !wipeAcknowledged || wipeHouseholdMutation.isPending}
              onClick={() => wipeHouseholdMutation.mutate()}
            >
              {wipeHouseholdMutation.isPending ? t("Wiping…") : t("Permanently wipe all data")}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setConfirmingWipe(false);
                setConfirmWipeText("");
                setWipeAcknowledged(false);
              }}
            >
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}

      <h3 style={{ marginTop: "24px" }}>{t("Delete household")}</h3>
      {!confirmingDelete ? (
        <button type="button" className="danger" onClick={() => setConfirmingDelete(true)}>
          {t("Delete household")}
        </button>
      ) : (
        <div className="notice notice-error">
          <p>
            {tr("This permanently deletes {household} — every asset, service record, fuel and trip log, schedule, and member. Every other member (including any co-owners) loses access immediately. This cannot be undone.", {
              household: <strong>{household.name}</strong>,
            })}
          </p>
          <label style={{ marginTop: "12px" }}>
            {tr("Type {name} to confirm", { name: <strong>{household.name}</strong> })}
            <input value={confirmDeleteText} onChange={(e) => setConfirmDeleteText(e.target.value)} />
          </label>
          {deleteHouseholdMutation.isError && (
            <StatusMessage>{t("Something went wrong — the household was not deleted.")}</StatusMessage>
          )}
          <div className="form-actions" style={{ marginTop: "12px" }}>
            <button
              type="button"
              className="danger"
              disabled={confirmDeleteText !== household.name || deleteHouseholdMutation.isPending}
              onClick={() => deleteHouseholdMutation.mutate()}
            >
              {deleteHouseholdMutation.isPending ? t("Deleting…") : t("Permanently delete household")}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setConfirmingDelete(false);
                setConfirmDeleteText("");
              }}
            >
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
