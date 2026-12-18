#!/usr/bin/env bash
# Encrypted MongoDB backup. MANUAL ONLY: no workflow or cron calls this.
#
#   MONGODB_URI=...  BACKUP_PASSPHRASE_FILE=/path/to/file  scripts/ops/backup.sh [output-dir]
#
# - Reads the database URI from the environment and hands it to mongodump through a 0600 config
#   file, so the URI (with its password) never appears in `ps`.
# - Output: shortlink-<UTC time>.archive.gz.enc (mongodump --archive --gzip, then AES-256-CBC,
#   PBKDF2 600000 rounds) plus a .sha256 file for the ciphertext (catches corruption, not tampering).
# - The passphrase comes from a file only (mode 600), never from argv, env or chat.
# - Refuses the host's own databases (port 27017, any URI that mentions "openbot").
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${MONGODB_URI:?set MONGODB_URI (the database to back up)}"
: "${BACKUP_PASSPHRASE_FILE:?set BACKUP_PASSPHRASE_FILE (path to a file holding the passphrase)}"
out_dir="${1:-./backups}"

if printf '%s' "$MONGODB_URI" | grep -qi openbot; then echo "refusing: URI mentions openbot" >&2; exit 1; fi
if printf '%s' "$MONGODB_URI" | grep -Eq '^mongodb://([^/@]*@)?(localhost|127\.0\.0\.1|\[::1\])(:27017)?(/|$)'; then
  echo "refusing: local port 27017 is reserved for the host system" >&2; exit 1
fi
[ -f "$BACKUP_PASSPHRASE_FILE" ] || { echo "passphrase file not found" >&2; exit 1; }
[ "$(stat -c %a "$BACKUP_PASSPHRASE_FILE")" = "600" ] || { echo "passphrase file must be mode 600" >&2; exit 1; }
[ "$(wc -c <"$BACKUP_PASSPHRASE_FILE")" -ge 16 ] || { echo "passphrase must be at least 16 characters" >&2; exit 1; }

db_name="$(printf '%s' "$MONGODB_URI" | sed -E 's#^[^/]*//[^/]*/([^?]*).*#\1#')"
[ -n "$db_name" ] && [ "$db_name" != "$MONGODB_URI" ] || { echo "MONGODB_URI must name the database (…/shortlink_staging)" >&2; exit 1; }
tools="$("$here/install-mongo-tools.sh")"
umask 077
mkdir -p "$out_dir"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
printf 'uri: "%s"\n' "${MONGODB_URI%%/${db_name}*}" >"$tmp/mongo.yaml"
# ?authSource=... in the URI (user stored in another database, e.g. admin) is handed to mongodump explicitly
auth_db="$(printf '%s' "$MONGODB_URI" | sed -nE 's/.*[?&]authSource=([^&]*).*/\1/p')"
auth=(); [ -n "$auth_db" ] && auth=(--authenticationDatabase "$auth_db")

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$out_dir/shortlink-$stamp.archive.gz.enc"
extra=()
[ -n "${BACKUP_EXCLUDE_COLLECTIONS:-}" ] && for c in ${BACKUP_EXCLUDE_COLLECTIONS//,/ }; do extra+=(--excludeCollection "$c"); done

"$tools/mongodump" --config "$tmp/mongo.yaml" --db "$db_name" ${auth[@]+"${auth[@]}"} --archive --gzip --quiet ${extra[@]+"${extra[@]}"} \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$BACKUP_PASSPHRASE_FILE" -out "$file"
[ -s "$file" ] || { echo "backup is empty, removing" >&2; rm -f "$file"; exit 1; }
(cd "$out_dir" && sha256sum "$(basename "$file")" >"$(basename "$file").sha256")
echo "$file"
