#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 WrinkleByte LLC
# SPDX-License-Identifier: AGPL-3.0-only
#
# Backs up a Docker Compose deployment of the server: the database AND the
# attachment files (photos, receipts, Library documents). A database dump alone
# is not a backup of this server: the files live in their own volume.
#
# Usage, from the folder with your docker-compose.prod.yml and .env:
#   scripts/backup.sh DEST_DIR [KEEP]
#
# Writes DEST_DIR/wrinklebyte-YYYYMMDD-HHMMSS/ with:
#   database.dump     pg_dump custom format (restore with pg_restore, see README)
#   attachments.tar   every file under /data/attachments
#   MANIFEST.txt      what was backed up, with sizes and checksums
# then keeps the newest KEEP backups there (default 14) and removes older ones.
# A backup is written under a .partial name and only renamed when complete, so
# a failed run never counts towards KEEP and never replaces a good backup.
#
# Nightly at 03:15, for example (crontab -e):
#   15 3 * * * cd /path/to/deployment && scripts/backup.sh /mnt/backups/wrinklebyte >> backup.log 2>&1
set -euo pipefail

dest="${1:?usage: scripts/backup.sh DEST_DIR [KEEP]}"
keep="${2:-14}"
compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
[[ -f "$compose_file" ]] || compose_file="docker-compose.yml"
dc() { docker compose -f "$compose_file" "$@"; }

[[ "$keep" =~ ^[0-9]+$ && "$keep" -ge 1 ]] || { echo "KEEP must be a whole number, 1 or more" >&2; exit 2; }
mkdir -p "$dest"
stamp="$(date +%Y%m%d-%H%M%S)"
final="$dest/wrinklebyte-$stamp"
work="$final.partial"
trap 'rm -rf "$work"' EXIT
mkdir -m 700 "$work"

echo "[backup] $(date -Is) database"
dc exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$work/database.dump"
tables="$(dc exec -T postgres pg_restore -l < "$work/database.dump" | grep -c "TABLE DATA" || true)"
if [[ "${tables:-0}" -lt 1 ]]; then
    echo "[backup] the database dump has no tables; not keeping it" >&2
    exit 1
fi

echo "[backup] $(date -Is) attachment files"
dc exec -T server tar -C /data -cf - attachments > "$work/attachments.tar"
files="$(tar -tf "$work/attachments.tar" | grep -vc '/$' || true)"

# The server's generated keys. SECRETS_KEY decrypts the email password and
# Tailscale credential kept in the database; without it a restore on a new
# machine needs both entered again. Absent when every key is set in .env.
echo "[backup] $(date -Is) server keys"
if dc exec -T server sh -c 'test -s /data/secrets.env && cat /data/secrets.env' > "$work/secrets.env" 2>/dev/null; then
    keys_line="secrets.env      kept (server keys; keep this backup private)"
else
    rm -f "$work/secrets.env"
    keys_line="secrets.env      none (keys are set in .env; back that up too)"
fi

{
    echo "WrinkleByte server backup, $(date -Is)"
    echo "database.dump    $(stat -c %s "$work/database.dump") bytes, $tables tables, sha256 $(sha256sum "$work/database.dump" | cut -d' ' -f1)"
    echo "attachments.tar  $(stat -c %s "$work/attachments.tar") bytes, $files files, sha256 $(sha256sum "$work/attachments.tar" | cut -d' ' -f1)"
    echo "$keys_line"
} > "$work/MANIFEST.txt"
chmod 600 "$work"/*

mv "$work" "$final"
trap - EXIT
echo "[backup] $(date -Is) done: $final ($tables tables, $files files)"

# Keep the newest $keep complete backups.
mapfile -t old < <(ls -1d "$dest"/wrinklebyte-[0-9]*-[0-9]* 2>/dev/null | grep -v '\.partial$' | sort -r | tail -n +"$((keep + 1))")
for dir in "${old[@]}"; do
    echo "[backup] removing old backup $dir"
    rm -rf -- "$dir"
done
