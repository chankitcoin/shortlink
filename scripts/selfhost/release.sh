#!/usr/bin/env bash
# Versioned releases for the self-hosted Shortlink. Run as the service user (shortlink), never as root.
#
#   release.sh build [git-ref]   build into releases/<id> (default ref: origin/main); does NOT touch what is running
#   release.sh switch <id>       point `current` at the release, restart api + web, health-check, auto-rollback on failure
#   release.sh rollback          switch back to the release that was current before the last switch
#   release.sh list | gc         show releases | delete all but the newest 3, current and previous
#
# Env (defaults): SHORTLINK_ROOT=/opt/shortlink  ENV_DIR=/etc/shortlink  SHORTLINK_SRC=$ROOT/src (a git clone)
#   API_PORT=4480 WEB_PORT=3480  NO_FETCH=1 (skip git fetch)
#   RESTART_CMD=<program taking "api" or "web">  default: sudo -n systemctl restart shortlink-<name>.service
# Nothing here deploys by itself: a human (or an approved routine) runs it.
set -euo pipefail
ROOT="${SHORTLINK_ROOT:-/opt/shortlink}"
ENV_DIR="${ENV_DIR:-/etc/shortlink}"
SRC="${SHORTLINK_SRC:-$ROOT/src}"
ROOT="$(realpath -m "$ROOT")"; ENV_DIR="$(realpath -m "$ENV_DIR")"; SRC="$(realpath -m "$SRC")"
API_PORT="${API_PORT:-4480}"; WEB_PORT="${WEB_PORT:-3480}"
REL="$ROOT/releases"
cd / # the caller may stand in a folder user `shortlink` cannot read; every path below is absolute
[ "$(id -u)" != 0 ] || { echo "do not run as root; use the shortlink user" >&2; exit 1; }

restart() { # api|web
  if [ -n "${RESTART_CMD:-}" ]; then "$RESTART_CMD" "$1"; else sudo -n /usr/bin/systemctl restart "shortlink-$1.service"; fi
}
current_id() { local l; l="$(readlink "$ROOT/current" 2>/dev/null || true)"; [ -n "$l" ] && basename "$l" || true; }
code() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$@" 2>/dev/null || true; }
healthy() { # wait up to 60 s for api, web and the rewrite web -> api
  for _ in $(seq 1 30); do
    if [ "$(code "http://127.0.0.1:$API_PORT/api/v1/health")" = 200 ] \
      && [ "$(code "http://127.0.0.1:$WEB_PORT/")" = 200 ] \
      && [ "$(code "http://127.0.0.1:$WEB_PORT/api/v1/health")" = 200 ]; then return 0; fi
    sleep 2
  done
  return 1
}
point() { # atomically replace the `current` symlink
  ln -sfn "$REL/$1" "$ROOT/current.new" && mv -T "$ROOT/current.new" "$ROOT/current"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  build)
    ref="${1:-origin/main}"
    [ -d "$SRC/.git" ] || { echo "no git clone at $SRC (set SHORTLINK_SRC)" >&2; exit 1; }
    [ -f "$ENV_DIR/web.env" ] || { echo "missing $ENV_DIR/web.env (API_URL is read at build time)" >&2; exit 1; }
    [ -z "${NO_FETCH:-}" ] && git -C "$SRC" fetch -q origin
    # What will be baked into the web bundle; check-public.sh compares it with the running API.
    marks="$(set -a; . "$ENV_DIR/web.env"; set +a
      for n in NEXT_PUBLIC_LOCAL_ONLY_MODE NEXT_PUBLIC_WITHOUT_KEYS NEXT_PUBLIC_EMAIL_OFF; do
        case "${!n:-}" in ''|true|false) ;; *) echo "$n must be true, false or empty" >&2; exit 1 ;; esac
      done
      if [ "${NEXT_PUBLIC_LOCAL_ONLY_MODE:-}" = true ] && [ "${NEXT_PUBLIC_WITHOUT_KEYS:-}" = true ]; then
        echo "NEXT_PUBLIC_LOCAL_ONLY_MODE and NEXT_PUBLIC_WITHOUT_KEYS cannot both be true" >&2; exit 1; fi
      if [ "${NEXT_PUBLIC_LOCAL_ONLY_MODE:-}" = true ]; then mode=local-only
      elif [ "${NEXT_PUBLIC_WITHOUT_KEYS:-}" = true ]; then mode=public-without-keys
      elif [ -z "${NEXT_PUBLIC_TURNSTILE_SITE_KEY:-}" ]; then mode=no-site-key
      else mode=public; fi
      [ "${NEXT_PUBLIC_EMAIL_OFF:-}" = true ] && email=off || email=on
      echo "mode=$mode email=$email")"
    sha="$(git -C "$SRC" rev-parse --short=8 "$ref")"
    id="$(date -u +%Y%m%d-%H%M%S)-$sha"
    mkdir -p "$REL"; tmp="$REL/.building-$id"; rm -rf "$tmp"; mkdir "$tmp"
    trap 'rm -rf "$tmp"' ERR
    git -C "$SRC" archive "$ref" | tar -x -C "$tmp"
    (
      cd "$tmp"
      export REDISMS_DISABLE_POSTINSTALL=1 MONGOMS_DISABLE_POSTINSTALL=1 # test-only packages, skip their downloads/compiles
      set -a; . "$ENV_DIR/web.env"; set +a
      npm ci --include=dev --no-audit --no-fund >/dev/null
      npm run build --workspace @shortlink/shared --workspace @shortlink/api >/dev/null
      npm run build --workspace @shortlink/web >/dev/null
    )
    mkdir -p "$tmp/apps/web/.next/cache"
    [ -f "$tmp/apps/api/dist/main.js" ] && [ -d "$tmp/apps/web/.next" ] || { echo "build output missing" >&2; exit 1; }
    echo "$ref $sha $(date -u +%FT%TZ) $marks" >"$tmp/RELEASE"
    mv "$tmp" "$REL/$id"; trap - ERR
    echo "$id"
    ;;
  switch)
    id="${1:?usage: release.sh switch <id>}"
    [ -f "$REL/$id/RELEASE" ] || { echo "release $id not found or not finished" >&2; exit 1; }
    prev="$(current_id)"
    [ "$prev" != "$id" ] || { echo "already on $id"; exit 0; }
    point "$id"
    [ -n "$prev" ] && ln -sfn "$REL/$prev" "$ROOT/previous"
    restart api; restart web
    if healthy; then echo "switched to $id (previous: ${prev:-none})"; exit 0; fi
    echo "health check FAILED on $id" >&2
    if [ -n "$prev" ]; then
      point "$prev"; restart api; restart web
      if healthy; then echo "rolled back to $prev" >&2; else echo "rollback to $prev is NOT healthy either, look at: journalctl --namespace=shortlink" >&2; fi
    fi
    exit 1
    ;;
  rollback)
    [ -L "$ROOT/previous" ] || { echo "no previous release recorded" >&2; exit 1; }
    prev="$(basename "$(readlink "$ROOT/previous")")"
    exec "$0" switch "$prev"
    ;;
  list)
    cur="$(current_id)"
    for d in $(ls -1 "$REL" 2>/dev/null | grep -v '^\.' | sort); do
      [ "$d" = "$cur" ] && echo "* $d  $(cat "$REL/$d/RELEASE" 2>/dev/null)" || echo "  $d  $(cat "$REL/$d/RELEASE" 2>/dev/null)"
    done
    ;;
  gc)
    cur="$(current_id)"; prev="$(basename "$(readlink "$ROOT/previous" 2>/dev/null || true)" 2>/dev/null || true)"
    keep="$(ls -1 "$REL" | grep -v '^\.' | sort | tail -3)"
    for d in $(ls -1 "$REL" | grep -v '^\.'); do
      if [ "$d" = "$cur" ] || [ "$d" = "$prev" ] || printf '%s\n' "$keep" | grep -qx "$d"; then continue; fi
      rm -rf "${REL:?}/$d"; echo "removed $d"
    done
    ;;
  *) echo "usage: release.sh build [ref] | switch <id> | rollback | list | gc" >&2; exit 2 ;;
esac
