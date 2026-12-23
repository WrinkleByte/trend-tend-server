// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { restoreBackup, type RestoreConflict, type RestoreSummary } from '../../api/restore';
import { StatusMessage } from "../../components/StatusMessage";
import { plural, t } from "../../i18n/index.ts";
import { tr } from "../../i18n/rich.tsx";

interface RestoreState {
  status: 'idle' | 'restoring' | 'conflict' | 'success' | 'error';
  conflict?: RestoreConflict;
  summary?: RestoreSummary;
  errorMessage?: string;
}

function parseConflict(error: ApiError): RestoreConflict | null {
  try {
    const body = JSON.parse(error.message);
    return body?.detail ?? null;
  } catch {
    return null;
  }
}

interface RestoreBackupProps {
  onRestored: () => void;
}

export function RestoreBackup({ onRestored }: RestoreBackupProps) {
  const [state, setState] = useState<RestoreState>({ status: 'idle' });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingFileRef = useRef<File | null>(null);

  const runRestore = async (file: File, force: boolean) => {
    setState({ status: 'restoring' });
    try {
      const summary = await restoreBackup(file, force);
      setState({ status: 'success', summary });
      onRestored();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const conflict = parseConflict(error);
        if (conflict) {
          pendingFileRef.current = file;
          setState({ status: 'conflict', conflict });
          return;
        }
      }
      setState({
        status: 'error',
        errorMessage: error instanceof ApiError ? error.message : t("Restore failed. Check console for details."),
      });
      console.error('Restore failed:', error);
    }
  };

  const handleFileChosen = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // allow re-choosing the same file after a failed attempt
    if (!file) return;
    void runRestore(file, false);
  };

  const handleConfirmOverride = () => {
    const file = pendingFileRef.current;
    if (!file) return;
    void runRestore(file, true);
  };

  const handleCancelOverride = () => {
    pendingFileRef.current = null;
    setState({ status: 'idle' });
  };

  return (
    <section className="panel">
      <h3>{t("Restore from backup")}</h3>
      <p>
        {tr("Seed this household from a JSON backup zip (produced by the Export page, mobile or web). Every restored record gets a brand-new id — this {adds} data, it does not merge or overwrite by matching against the backup's original records.", {
          adds: <strong>{t("adds")}</strong>,
        })}
      </p>
      <p className="notice notice-warning" style={{ marginTop: '12px' }}>
        {t("This is for seeding a household that has no data yet — recovering a device that's still connected to a household with existing data should use that connection's normal sync instead, not this. Restoring into a household that already has data risks visible duplicates (see the override warning below).")}
      </p>

      <div style={{ marginTop: '16px' }}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip"
          onChange={handleFileChosen}
          disabled={state.status === 'restoring'}
        />
      </div>

      {state.status === 'restoring' && <p style={{ marginTop: '12px' }}>{t("Restoring…")}</p>}

      {state.status === 'conflict' && state.conflict && (
        <div className="notice notice-error">
          <h4>{t("This household already has data")}</h4>
          <p>
            {t("{assets} assets, {fuelLogs} fuel logs, {records} maintenance records, {schedules} maintenance schedules already exist here.", {
              assets: state.conflict.existing_assets,
              fuelLogs: state.conflict.existing_fuel_logs,
              records: state.conflict.existing_maintenance_records,
              schedules: state.conflict.existing_maintenance_schedules,
            })}
          </p>
          <p>
            <strong>{t("Restoring anyway will not merge or replace this data — it adds the backup's records alongside what's already here.")}</strong>{" "}
            {t("If the backup and the existing data overlap (e.g. this is the same household restored from an old snapshot), you will end up with duplicates of everything that overlaps. Only continue if you specifically intend that.")}
          </p>
          <div className="form-actions">
            <button className="danger" onClick={handleConfirmOverride}>
              {t("Restore anyway (may create duplicates)")}
            </button>
            <button className="secondary" onClick={handleCancelOverride}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}

      {state.status === 'success' && state.summary && (
        <div className="notice notice-success">
          <h4>{t("Restore complete")}</h4>
          <p>
            {t("{assets} assets, {fuelLogs} fuel logs, {records} maintenance records, {schedules} maintenance schedules, {files} attachment files restored.", {
              assets: state.summary.assets,
              fuelLogs: state.summary.fuel_logs,
              records: state.summary.maintenance_records,
              schedules: state.summary.maintenance_schedules,
              files: state.summary.attachments,
            })}
            {(state.summary.trip_logs ?? 0) > 0 &&
              " " + plural(state.summary.trip_logs ?? 0, "{n} trip restored.", "{n} trips restored.")}
            {state.summary.skipped_attachments > 0 &&
              " " +
                t("{n} attachment(s) skipped (no file bundled in the backup, or nothing in the backup to attach it to).", {
                  n: state.summary.skipped_attachments,
                })}
          </p>
        </div>
      )}

      {state.status === 'error' && <StatusMessage style={{ marginTop: '12px' }}>{state.errorMessage}</StatusMessage>}
    </section>
  );
}
