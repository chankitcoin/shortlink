#!/usr/bin/env bash
# May the site go online? Read-only. Run by shortlink-tunnel.service before cloudflared starts, and by hand before step 8
# of docs/SELF-HOST.md:   /opt/shortlink/current/scripts/selfhost/check-public.sh
# Refuses in LOCAL_ONLY_MODE (API or web build), and when API and web build disagree about CAPTCHA or email.
# Without CAPTCHA and Safe Browsing it says ok only when the owner chose that in both: PUBLIC_WITHOUT_KEYS=true
# in api.env and NEXT_PUBLIC_WITHOUT_KEYS=true in web.env.
#
# Exit: 0 = may go online, 1 = refused, 255 = site does not answer (systemd tries again).
# Env (defaults): SHORTLINK_ROOT=/opt/shortlink  WEB_PORT=3480  PUBLIC_HOST=short.macdev.online  WAIT=60 (seconds)
set -uo pipefail
ROOT="${SHORTLINK_ROOT:-/opt/shortlink}"; WEB_PORT="${WEB_PORT:-3480}"
PUBLIC_HOST="${PUBLIC_HOST:-short.macdev.online}"; WAIT="${WAIT:-60}"
refuse() { echo "REFUSED to go public: $1 (docs/SELF-HOST.md, \"Local-only mode\")" >&2; exit 1; }

release="$(cat "$ROOT/current/RELEASE" 2>/dev/null || true)"
case "$release " in
  *" mode=public "*) captcha=on ;;
  *" mode=public-without-keys "*) captcha=off ;;
  *mode=local-only*) refuse "the running web build has NEXT_PUBLIC_LOCAL_ONLY_MODE=true, CAPTCHA is off" ;;
  *mode=no-site-key*) refuse "the running web build has no NEXT_PUBLIC_TURNSTILE_SITE_KEY" ;;
  *) refuse "the running release does not say how it was built; build a new one" ;;
esac

case "$release " in *" email=off "*) email=off ;; *) email=on ;; esac

# Ask the way a visitor would: by the public name. In local-only mode the API answers 403 to that.
end=$((SECONDS + WAIT))
while :; do
  answer="$(curl -s -m 5 -w '\n%{http_code}' -H "Host: $PUBLIC_HOST" "http://127.0.0.1:$WEB_PORT/api/v1/health" || true)"
  code="${answer##*$'\n'}"
  case "$code" in
    200)
      [[ "$answer" == *"\"captcha\":\"$captcha\""* ]] || refuse "the web build has CAPTCHA $captcha but the API does not (PUBLIC_WITHOUT_KEYS must match NEXT_PUBLIC_WITHOUT_KEYS)"
      [[ "$answer" == *"\"email\":\"$email\""* ]] || refuse "the web build has email $email but the API does not (MAIL_PROVIDER=none must match NEXT_PUBLIC_EMAIL_OFF)"
      if [ "$captcha" = on ]; then echo "ok: CAPTCHA and Safe Browsing are on, $PUBLIC_HOST may go online"
      else echo "ok, by the owner's choice WITHOUT CAPTCHA and Safe Browsing: $PUBLIC_HOST may go online"; fi
      exit 0 ;;
    403) refuse "the API has LOCAL_ONLY_MODE=true, CAPTCHA and Safe Browsing are off" ;;
  esac
  [ "$SECONDS" -lt "$end" ] || { echo "the site does not answer (HTTP $code)" >&2; exit 255; }
  sleep 2
done
