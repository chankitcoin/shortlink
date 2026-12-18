#!/usr/bin/env bash
# Read-only post-deploy smoke test. Only sends GET/HEAD/OPTIONS requests.
# Usage: WEB_URL=https://short.macdev.online API_URL=https://api.short.macdev.online \
#        [KNOWN_CODE=abc123] bash scripts/ops/smoke-deploy.sh
# Not run by any workflow. Run it by hand after a deploy the owner approved.
set -u
WEB_URL="${WEB_URL:-}"; API_URL="${API_URL:-}"
[ -n "$WEB_URL" ] && [ -n "$API_URL" ] || { echo "Set WEB_URL and API_URL"; exit 2; }
WEB_URL="${WEB_URL%/}"; API_URL="${API_URL%/}"
pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass+1)); }
bad() { echo "FAIL  $1"; fail=$((fail+1)); }
code() { curl -s -o /dev/null -m 30 -w '%{http_code}' "$@"; }
hdr()  { curl -s -I -m 30 "$@" | tr -d '\r'; }

[ "$(code "$WEB_URL/")" = 200 ] && ok "web / returns 200" || bad "web / returns 200"
h=$(code "$API_URL/api/v1/health")
[ "$h" = 200 ] && ok "api health 200" || bad "api health ($h)"
body=$(curl -s -m 30 "$API_URL/api/v1/health"); echo "      health: $body"
echo "$body" | grep -q '"mongo"' && ok "health reports mongo" || bad "health reports mongo"

wh=$(hdr "$WEB_URL/")
for n in strict-transport-security x-content-type-options content-security-policy referrer-policy; do
  echo "$wh" | grep -qi "^$n:" && ok "web header $n" || bad "web header $n"
done
[ "$(code "$API_URL/api/v1/r/zzzzzz0")" = 404 ] && ok "unknown code returns 404" || bad "unknown code returns 404"
[ "$(code "$API_URL/api/v1/r/!!bad")" = 404 ] || [ "$(code "$API_URL/api/v1/r/!!bad")" = 400 ] && ok "invalid code rejected" || bad "invalid code rejected"

if [ -n "${KNOWN_CODE:-}" ]; then
  rc=$(code "$API_URL/api/v1/r/$KNOWN_CODE"); [ "$rc" = 302 ] && ok "known code redirects (302)" || bad "known code ($rc)"
fi
case "$WEB_URL" in https://*)
  http="http://${WEB_URL#https://}"
  r=$(code "$http/"); case "$r" in 301|302|307|308) ok "http redirects to https ($r)";; *) bad "http to https ($r)";; esac;;
esac
# CORS: an unrelated origin must not be allowed
acao=$(curl -s -I -m 30 -H 'Origin: https://evil.example' "$API_URL/api/v1/health" | tr -d '\r' | grep -i '^access-control-allow-origin:' || true)
[ -z "$acao" ] && ok "CORS blocks foreign origin" || bad "CORS allows foreign origin: $acao"

echo "passed=$pass failed=$fail"; [ "$fail" -eq 0 ]
