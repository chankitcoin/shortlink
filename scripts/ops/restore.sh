#!/usr/bin/env bash
# Restores a backup made by backup.sh. MANUAL ONLY.
#
#   RESTORE_MONGODB_URI=...  BACKUP_PASSPHRASE_FILE=...  SOURCE_DB=shortlink_staging \
#     scripts/ops/restore.sh <backup.archive.gz.enc>
#
# - Restores into the database named in RESTORE_MONGODB_URI (SOURCE_DB is renamed to it, so a
#   rehearsal never overwrites the original). The name must start with "shortlink".
# - Without RESTORE_DROP=1 existing collections are left alone (restore fails on duplicates).
#   With RESTORE_DROP=1 each restored collection is dropped first: use it only on purpose.
# - Checks the .sha256 file when it sits next to the backup.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
file="${1:?usage: restore.sh <backup.archive.gz.enc>}"
: "${RESTORE_MONGODB_URI:?set RESTORE_MONGODB_URI (target database, name must start with shortlink)}"
: "${BACKUP_PASSPHRASE_FILE:?set BACKUP_PASSPHRASE_FILE}"
: "${SOURCE_DB:?set SOURCE_DB (database name inside the backup)}"

uri="$RESTORE_MONGODB_URI"
if printf '%s' "$uri" | grep -qi openbot; then echo "refusing: URI mentions openbot" >&2; exit 1; fi
if printf '%s' "$uri" | grep -Eq '^mongodb://([^/@]*@)?(localhost|127\.0\.0\.1|\[::1\])(:27017)?(/|$)'; then
  echo "refusing: local port 27017 is reserved for the host system" >&2; exit 1
fi
target_db="$(printf '%s' "$uri" | sed -E 's#^[^/]*//[^/]*/([^?]*).*#\1#')"
case "$target_db" in shortlink*) ;; *) echo "refusing: target database name must start with 'shortlink' (got '$target_db')" >&2; exit 1 ;; esac
[ -f "$file" ] || { echo "backup not found" >&2; exit 1; }
[ -f "$BACKUP_PASSPHRASE_FILE" ] || { echo "passphrase file not found" >&2; exit 1; }
if [ -f "$file.sha256" ]; then (cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256" >&2); fi

tools="$("$here/install-mongo-tools.sh")"
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
printf 'uri: "%s"\n' "${uri%%/${target_db}*}" >"$tmp/mongo.yaml"
auth_db="$(printf '%s' "$uri" | sed -nE 's/.*[?&]authSource=([^&]*).*/\1/p')"
auth=(); [ -n "$auth_db" ] && auth=(--authenticationDatabase "$auth_db")
drop=()
[ "${RESTORE_DROP:-0}" = "1" ] && drop=(--drop)

openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$file" \
  | "$tools/mongorestore" --config "$tmp/mongo.yaml" ${auth[@]+"${auth[@]}"} --archive --gzip --quiet \
      --nsFrom "${SOURCE_DB}.*" --nsTo "${target_db}.*" ${drop[@]+"${drop[@]}"}
echo "restored $(basename "$file") into $target_db"
