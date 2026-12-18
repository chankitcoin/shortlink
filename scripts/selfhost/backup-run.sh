#!/usr/bin/env bash
# What the daily timer runs: encrypted backup (scripts/ops/backup.sh) + verify it is readable + delete old ones.
# Env: MONGODB_URI, BACKUP_PASSPHRASE_FILE (from the unit), BACKUP_DIR, BACKUP_KEEP_DAYS (default 14).
# The backups stay on the SAME disk as the database: they protect against mistakes and bad deploys, NOT against a
# dead disk. Copy them elsewhere (docs/SELF-HOST.md, "Backups").
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="${BACKUP_DIR:?set BACKUP_DIR}"; keep="${BACKUP_KEEP_DAYS:-14}"
file="$("$here/../ops/backup.sh" "$dir")"
(cd "$dir" && sha256sum -c "$(basename "$file").sha256" >/dev/null) || { echo "backup checksum failed" >&2; exit 1; }
# Prove the passphrase decrypts it: the first 16 bytes must come out (a wrong passphrase gives nothing).
n="$( (set +o pipefail; openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$file" 2>/dev/null | head -c 16 | wc -c) )"
[ "$n" = 16 ] || { echo "backup does not decrypt" >&2; exit 1; }
find "$dir" -maxdepth 1 -name 'shortlink-*.archive.gz.enc*' -mtime "+$keep" -print -delete | sed 's/^/pruned /'
echo "backup ok: $file ($(du -h "$file" | cut -f1))"
