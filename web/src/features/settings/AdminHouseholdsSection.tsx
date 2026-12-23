// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteHouseholdAsAdmin,
  demoteUserFromInstanceAdmin,
  listAllHouseholds,
  promoteUserToInstanceAdmin,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { StatusMessage } from "../../components/StatusMessage";
import { plural, t } from "../../i18n/index.ts";

function formatCounts(counts: {
  assets: number;
  fuel_logs: number;
  trip_logs: number;
  maintenance_records: number;
  maintenance_schedules: number;
}): string {
  return [
    plural(counts.assets, "{n} asset", "{n} assets"),
    plural(counts.fuel_logs, "{n} fuel log", "{n} fuel logs"),
    plural(counts.trip_logs, "{n} trip log", "{n} trip logs"),
    plural(counts.maintenance_records, "{n} maintenance record", "{n} maintenance records"),
    plural(counts.maintenance_schedules, "{n} schedule", "{n} schedules"),
  ].join(" · ");
}

/**
 * Cross-household view — only ever visible to the instance admin, same
 * 403-renders-null gating as InstanceSettingsSection. Every other list
 * page in the app is scoped to the caller's own household; this is the
 * one deliberate exception.
 */
export function AdminHouseholdsSection() {
  const queryClient = useQueryClient();
  const { data: households, isError } = useQuery({
    queryKey: ["admin-households"],
    queryFn: listAllHouseholds,
    retry: false,
  });

  const promoteMutation = useMutation({
    mutationFn: (userId: string) => promoteUserToInstanceAdmin(userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-households"] }),
  });

  const demoteMutation = useMutation({
    mutationFn: (userId: string) => demoteUserFromInstanceAdmin(userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-households"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (householdId: string) => deleteHouseholdAsAdmin(householdId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-households"] }),
  });

  if (isError || !households) return null;

  const pending = promoteMutation.isPending || demoteMutation.isPending || deleteMutation.isPending;
  const error = promoteMutation.error ?? demoteMutation.error ?? deleteMutation.error;

  function handleDelete(householdId: string, householdName: string) {
    if (window.confirm(t("Permanently delete \"{householdName}\" and everything in it? This cannot be undone.", { householdName: householdName }))) {
      deleteMutation.mutate(householdId);
    }
  }

  return (
    <section className="panel">
      <span className="panel-eyebrow">{t("Instance admin")}</span>
      <h2>{t("All households")}</h2>
      <p>
        {t("Every household on this instance, who belongs to each, and how much data they hold. Promoting a member gives them this same instance-wide access, including SMTP config and this household list.")}
      </p>
      {error && (
        <StatusMessage>{error instanceof ApiError ? error.message : t("Something went wrong.")}</StatusMessage>
      )}

      <ul className="admin-household-list">
        {households.map((household) => (
          <li key={household.id}>
            <div className="admin-household-header">
              <strong>{household.name}</strong>
              <span className="admin-household-counts">{formatCounts(household.record_counts)}</span>
              <button
                type="button"
                className="danger admin-household-delete"
                title={t("Delete {name}", { name: household.name })}
                aria-label={t("Delete {name}", { name: household.name })}
                disabled={pending}
                onClick={() => handleDelete(household.id, household.name)}
              >
                ×
              </button>
            </div>
            <ul className="admin-member-list">
              {household.members.map((member) => (
                <li key={member.user_id}>
                  <span>{member.display_name}</span>
                  <span className="member-email">{member.email}</span>
                  <span className="member-role">{member.role}</span>
                  {member.is_instance_admin ? (
                    <>
                      <span className="panel-eyebrow">{t("Admin")}</span>
                      <button
                        type="button"
                        className="secondary"
                        disabled={pending}
                        onClick={() => demoteMutation.mutate(member.user_id)}
                      >
                        {t("Demote")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      disabled={pending}
                      onClick={() => promoteMutation.mutate(member.user_id)}
                    >
                      {t("Promote to admin")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
