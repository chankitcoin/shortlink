#!/usr/bin/env bash
# Fills the @NAME@ values of deploy/selfhost/conf/*.conf and writes the result.
#   scripts/selfhost/render-config.sh <out-dir> [DATA_DIR=/var/lib/shortlink] [CONF_DIR=/etc/shortlink]
#                                      [MONGO_PORT=27480] [REDIS_PORT=6480]
# Output files: mongod.conf, redis.conf. Never touches /etc by itself.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?usage: render-config.sh <out-dir> [NAME=value ...]}"; shift
DATA_DIR=/var/lib/shortlink; CONF_DIR=/etc/shortlink; MONGO_PORT=27480; REDIS_PORT=6480
for kv in "$@"; do
  case "$kv" in DATA_DIR=*|CONF_DIR=*|MONGO_PORT=*|REDIS_PORT=*) eval "${kv%%=*}=\"\${kv#*=}\"" ;; *) echo "unknown $kv" >&2; exit 2 ;; esac
done
case "$MONGO_PORT" in 27017) echo "refusing port 27017 (host system)" >&2; exit 1 ;; esac
case "$REDIS_PORT" in 6379) echo "refusing port 6379 (host system)" >&2; exit 1 ;; esac
mkdir -p "$out"
for f in mongod.conf redis.conf; do
  sed -e "s#@DATA_DIR@#$DATA_DIR#g" -e "s#@CONF_DIR@#$CONF_DIR#g" \
      -e "s#@MONGO_PORT@#$MONGO_PORT#g" -e "s#@REDIS_PORT@#$REDIS_PORT#g" \
      "$here/../../deploy/selfhost/conf/$f" >"$out/$f"
done
echo "$out"
