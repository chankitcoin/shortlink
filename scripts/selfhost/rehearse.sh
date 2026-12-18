#!/usr/bin/env bash
# Rehearsal of the self-host plan WITHOUT sudo, systemd, DNS or any real service: everything runs from a throw-away
# folder on 127.0.0.1 with free random ports (never 27017 / 6379). Builds HEAD of this repo (committed state).
#   bash scripts/selfhost/rehearse.sh            # ~5 min (npm ci + builds)
# Env: KEEP=1 keeps the folder. REHEARSAL_CACHE=dir with the pinned tarballs avoids re-downloading.
# Stops only the processes it started itself.
set -uo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d /tmp/shortlink-rehearsal.XXXXXX)"
PIDS="$T/pids"; : >"$PIDS"
pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass+1)); }
bad() { echo "FAIL  $1"; fail=$((fail+1)); }
check() { local name="$1"; shift; if "$@" >"$T/last.out" 2>&1; then ok "$name"; else bad "$name"; sed 's/^/      /' "$T/last.out" | tail -n 15; fi; }
stop_all() { while read -r p; do kill "$p" 2>/dev/null || true; done <"$PIDS"; sleep 1; while read -r p; do kill -9 "$p" 2>/dev/null || true; done <"$PIDS"; }
cleanup() { stop_all; [ -n "${KEEP:-}" ] && echo "kept $T" || rm -rf "$T"; }
trap cleanup EXIT
# runs a command from a folder the process cannot read (like a folder under /var/lib/openbot for user shortlink)
incwd() { ( d="$(mktemp -d "$T/cwd.XXXXXX")"; cd "$d"; chmod 000 "$d"; "$@" ); }
echo "load average: $(cut -d' ' -f1-3 /proc/loadavg)   folder: $T"

port() { node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
MP=$(port); RP=$(port); AP=$(port); WP=$(port)
O="$T/opt"; E="$T/etc"; D="$T/var"
mkdir -p "$O/releases" "$E" "$D/mongo" "$D/redis" "$D/backups"
chmod 700 "$D/mongo" "$D/redis" "$D/backups"

# ---- 1) pinned binaries: checksums ------------------------------------------------------------------------------
cache="${REHEARSAL_CACHE:-$REPO/.dev/dl-named}"; mkdir -p "$cache"
# Downloads are checked against the pinned SHA-256 in install-binaries.sh. Redis is compiled for real (set REHEARSAL_SKIP_REDIS_BUILD=1 to skip, e.g. when short of time).
SKIP_REDIS_BUILD="${REHEARSAL_SKIP_REDIS_BUILD:-}" check "install-binaries: pinned downloads verify, unpack, Redis compiles" nice -n 10 bash "$REPO/scripts/selfhost/install-binaries.sh" --prefix "$O" --cache "$cache"
check "mongod 7.0.50 installed" bash -c "'$O/bin/mongod' --version | head -1 | grep -q 'v7.0.50'"
if [ -n "${REHEARSAL_SKIP_REDIS_BUILD:-}" ]; then ln -sfn "${REDISMS_SYSTEM_BINARY:?set REDISMS_SYSTEM_BINARY when skipping the Redis build}" "$O/bin/redis-server"; fi
check "redis-server is 7.2.17" bash -c "'$O/bin/redis-server' --version | grep -q 'v=7.2.17'"
mkdir -p "$T/tamper" && cp "$cache/redis-7.2.17.tar.gz" "$T/tamper/" && printf 'x' >>"$T/tamper/redis-7.2.17.tar.gz"
cp "$cache/mongodb-linux-x86_64-ubuntu2204-7.0.50.tgz" "$cache/mongodb-database-tools-ubuntu2204-x86_64-100.20.1.tgz" "$T/tamper/"
if OFFLINE=1 SKIP_REDIS_BUILD=1 bash "$REPO/scripts/selfhost/install-binaries.sh" --prefix "$T/opt-tamper" --cache "$T/tamper" >"$T/last.out" 2>&1; then bad "damaged Redis tarball is refused"; else grep -q "CHECKSUM MISMATCH\|FAILED" "$T/last.out" && [ ! -e "$T/opt-tamper/vendor/redis-7.2.17" ] && ok "damaged Redis tarball is refused" || bad "damaged Redis tarball is refused (no checksum message)"; fi

# ---- 2) config from the templates + secrets ---------------------------------------------------------------------
bash "$REPO/scripts/selfhost/render-config.sh" "$E" "DATA_DIR=$D" "CONF_DIR=$E" "MONGO_PORT=$MP" "REDIS_PORT=$RP" >/dev/null
check "render-config refuses port 27017 and 6379" bash -c "! bash '$REPO/scripts/selfhost/render-config.sh' '$T/x' MONGO_PORT=27017 && ! bash '$REPO/scripts/selfhost/render-config.sh' '$T/x' REDIS_PORT=6379"
umask 077
for n in mongo-admin mongo-app mongo-backup backup redis; do openssl rand -hex 24 >"$E/$n.pass"; done
echo "requirepass $(cat "$E/redis.pass")" >"$E/redis-auth.conf"
sed -e "s#27480#$MP#; s#6480#$RP#; s#PORT=4480#PORT=$AP#" \
    -e "s#shortlink_app:CHANGE_ME#shortlink_app:$(cat "$E/mongo-app.pass")#; s#redis://:CHANGE_ME#redis://:$(cat "$E/redis.pass")#" \
    -e "s#^JWT_ACCESS_SECRET=.*#JWT_ACCESS_SECRET=$(openssl rand -hex 32)#; s#^REFRESH_TOKEN_SECRET=.*#REFRESH_TOKEN_SECRET=$(openssl rand -hex 32)#; s#^IP_HASH_SECRET=.*#IP_HASH_SECRET=$(openssl rand -hex 32)#" \
    -e "s#^TURNSTILE_SECRET=.*#TURNSTILE_SECRET=rehearsal-not-a-real-secret-0000#; s#^SAFE_BROWSING_API_KEY=.*#SAFE_BROWSING_API_KEY=rehearsal-not-a-real-key#" \
    -e "s#short.macdev.online#short.rehearsal.invalid#" \
    "$REPO/deploy/selfhost/env/api.env.example" >"$E/api.env"
sed -e "s#4480#$AP#" -e "s#^NEXT_PUBLIC_TURNSTILE_SITE_KEY=.*#NEXT_PUBLIC_TURNSTILE_SITE_KEY=rehearsal-not-a-real-key#" "$REPO/deploy/selfhost/env/web.env.example" >"$E/web.env"
check "no CHANGE_ME left in the rehearsal api.env" bash -c "! grep -q CHANGE_ME '$E/api.env'"

# ---- 3) databases (auth ON, loopback only) ----------------------------------------------------------------------
"$O/bin/mongod" --config "$E/mongod.conf" >"$T/mongod.log" 2>&1 & echo $! >>"$PIDS"
"$O/bin/redis-server" "$E/redis.conf" >"$T/redis.log" 2>&1 & echo $! >>"$PIDS"
for _ in $(seq 1 40); do (echo >/dev/tcp/127.0.0.1/$MP) 2>/dev/null && (echo >/dev/tcp/127.0.0.1/$RP) 2>/dev/null && break; sleep 0.5; done
check "mongod and redis listen on 127.0.0.1 only" bash -c "[ \"\$(ss -ltnH | awk '{print \$4}' | grep -E ':($MP|$RP)\$' | sort | tr '\\n' ' ')\" = \"\$(printf '127.0.0.1:%s\\n' $MP $RP | sort | tr '\\n' ' ')\" ]"
check "redis refuses a client without the password" bash -c "! (printf 'PING\r\n' | timeout 3 bash -c 'exec 3<>/dev/tcp/127.0.0.1/$RP; cat >&3; head -c 20 <&3' | grep -q PONG)"

# ---- 4) release: build, switch, health ---------------------------------------------------------------------------
cat >"$T/restart.sh" <<EOS
#!/usr/bin/env bash
# stands in for "sudo systemctl restart shortlink-<name>.service"
name="\$1"; pidf="$T/\$name.pid"
[ -f "\$pidf" ] && kill "\$(cat "\$pidf")" 2>/dev/null && sleep 1
cd "$O/current" || exit 1
if [ "\$name" = api ]; then
  (set -a; . "$E/api.env"; set +a; exec node apps/api/dist/main.js) >"$T/api.log" 2>&1 &
else
  cd apps/web; (set -a; . "$E/web.env"; set +a; exec node "$O/current/node_modules/next/dist/bin/next" start -p $WP -H 127.0.0.1) >"$T/web.log" 2>&1 &
fi
echo \$! >"\$pidf"; echo \$! >>"$PIDS"
EOS
chmod +x "$T/restart.sh"
sed -i "s#API_URL=http://127.0.0.1:[0-9]*#API_URL=http://127.0.0.1:$AP#" "$E/web.env"
git clone -q "$REPO" "$T/clone"
check "fresh clone has no node_modules (like /opt/shortlink/src)" bash -c "[ ! -e '$T/clone/node_modules' ]"
export SHORTLINK_ROOT="$O" ENV_DIR="$E" SHORTLINK_SRC="$T/clone" NO_FETCH=1 API_PORT=$AP WEB_PORT=$WP RESTART_CMD="$T/restart.sh"
echo "building HEAD ($(git -C "$REPO" rev-parse --short HEAD)) ... (a few minutes)"
R1="$(incwd bash "$T/clone/scripts/selfhost/release.sh" build HEAD 2>"$T/build.err" | tail -1)"
[ -n "$R1" ] && ok "release.sh build -> $R1" || { bad "release.sh build"; tail -15 "$T/build.err"; }
check "bootstrap-mongo (run from the built release, unreadable cwd) creates the users" incwd env MONGO_PORT=$MP ADMIN_PASS_FILE="$E/mongo-admin.pass" APP_PASS_FILE="$E/mongo-app.pass" BACKUP_USER_PASS_FILE="$E/mongo-backup.pass" node "$O/releases/$R1/scripts/selfhost/bootstrap-mongo.mjs"
check "bootstrap-mongo is safe to run twice" incwd env MONGO_PORT=$MP ADMIN_PASS_FILE="$E/mongo-admin.pass" APP_PASS_FILE="$E/mongo-app.pass" BACKUP_USER_PASS_FILE="$E/mongo-backup.pass" node "$O/releases/$R1/scripts/selfhost/bootstrap-mongo.mjs"
check "unauthenticated mongo access is refused" node -e "
const {MongoClient}=require('$O/releases/$R1/node_modules/mongodb');
(async()=>{const c=await MongoClient.connect('mongodb://127.0.0.1:$MP/shortlink_prod',{serverSelectionTimeoutMS:5000});
try{await c.db('shortlink_prod').collection('links').findOne({});process.exit(1)}catch(e){process.exit(e.code===13?0:2)}})().catch(()=>process.exit(3))"
cp -a "$O/releases/$R1" "$O/releases/${R1}-copy2"; sed -i 's/$/ copy2/' "$O/releases/${R1}-copy2/RELEASE"
cp -a "$O/releases/$R1" "$O/releases/${R1}-broken"; echo 'syntax error (' >"$O/releases/${R1}-broken/apps/api/dist/main.js"
check "first switch: restart + health (api, web, web->api rewrite)" incwd bash "$T/clone/scripts/selfhost/release.sh" switch "$R1"
check "api listens on 127.0.0.1 only (API_HOST unset)" bash -c "[ \"\$(ss -ltnH | awk '{print \$4}' | grep -E ':$AP\$' | sort -u)\" = '127.0.0.1:$AP' ]"
check "web listens on 127.0.0.1 only" bash -c "[ \"\$(ss -ltnH | awk '{print \$4}' | grep -E ':$WP\$' | sort -u)\" = '127.0.0.1:$WP' ]"

# ---- 5b) the web unit's sandbox, simulated with a mount namespace (no root needed): release read-only, only .next/cache writable
WP2=$(port)
cat >"$T/sandbox.sh" <<'EOS'
#!/usr/bin/env bash
set -e
rel="$1"; wp="$2"; env_file="$3"
mount --bind "$rel" "$rel"; mount -o remount,bind,ro "$rel"
mount --bind "$rel/apps/web/.next/cache" "$rel/apps/web/.next/cache"; mount -o remount,bind,rw "$rel/apps/web/.next/cache"
if touch "$rel/apps/api/dist/tamper" 2>/dev/null; then echo "API code is writable"; exit 3; fi
touch "$rel/apps/web/.next/cache/ok" || { echo "cache not writable"; exit 4; }
cd "$rel/apps/web"; set -a; . "$env_file"; set +a
node "$rel/node_modules/next/dist/bin/next" start -p "$wp" -H 127.0.0.1 >/dev/null 2>&1 &
pid=$!
for _ in $(seq 1 40); do [ "$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$wp/")" = 200 ] && break; sleep 1; done
c1="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$wp/")"
c2="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$wp/api/v1/health")"
kill $pid 2>/dev/null; wait $pid 2>/dev/null || true
[ "$c1" = 200 ] && [ "$c2" = 200 ] || { echo "web in read-only release answered $c1 / $c2"; exit 5; }
echo "web answered 200/200 with the release read-only"
EOS
chmod +x "$T/sandbox.sh"
if unshare -Urm true 2>/dev/null; then
  check "web runs with the release read-only and only .next/cache writable" unshare -Urm bash "$T/sandbox.sh" "$O/releases/$R1" "$WP2" "$E/web.env"
else echo "SKIP  mount namespaces not available here"; fi

# ---- 5) smoke + a real redirect through web -> api -> mongo/redis ------------------------------------------------
check "smoke-deploy.sh (read-only) against the rehearsal" env WEB_URL="http://127.0.0.1:$WP" API_URL="http://127.0.0.1:$WP" bash "$REPO/scripts/ops/smoke-deploy.sh"
node -e "
const {MongoClient,ObjectId}=require('$REPO/node_modules/mongodb');
(async()=>{const c=await MongoClient.connect('mongodb://shortlink_app:'+require('fs').readFileSync('$E/mongo-app.pass','utf8').trim()+'@127.0.0.1:$MP/shortlink_prod?authSource=admin');
const now=new Date();await c.db('shortlink_prod').collection('links').updateOne({code:'rehearsal'},{\$setOnInsert:{userId:new ObjectId(),code:'rehearsal',originalUrl:'https://example.com/ทดสอบ',title:'',isActive:true,status:'ok',clickCount:0,safetyCheckPending:false,expiresAt:null,deletedAt:null,createdAt:now,updatedAt:now,__v:0}},{upsert:true});await c.close()})()" >"$T/last.out" 2>&1 && ok "seed one link with the app user (limited role)" || { bad "seed one link"; cat "$T/last.out"; }
check "GET /rehearsal through web gives 302 to the target" bash -c "curl -s -o /dev/null -D - -A 'Mozilla/5.0 rehearsal' http://127.0.0.1:$WP/rehearsal | tr -d '\r' | grep -iE '^HTTP/.* 302|^location: https://example.com/'  | wc -l | grep -qx 2"
sleep 3

# ---- 6) backup -> restore into a scratch database ---------------------------------------------------------------
BURI="mongodb://shortlink_backup:$(cat "$E/mongo-backup.pass")@127.0.0.1:$MP/shortlink_prod?authSource=admin"
export PATH="$O/bin:$PATH"
check "backup-run.sh: encrypted, checksum ok, decrypts, prunes" env MONGODB_URI="$BURI" BACKUP_PASSPHRASE_FILE="$E/backup.pass" BACKUP_DIR="$D/backups" BACKUP_KEEP_DAYS=14 bash "$REPO/scripts/selfhost/backup-run.sh"
BK="$(ls "$D/backups"/*.enc | head -1)"
check "backup file is encrypted (Salted__ header, no plain 'shortlink' text)" bash -c "head -c 8 '$BK' | grep -q Salted__ && ! grep -qa 'example.com' '$BK'"
check "restore into shortlink_restore_check" env RESTORE_MONGODB_URI="mongodb://shortlink_backup:$(cat "$E/mongo-backup.pass")@127.0.0.1:$MP/shortlink_restore_check?authSource=admin" BACKUP_PASSPHRASE_FILE="$E/backup.pass" SOURCE_DB=shortlink_prod bash "$REPO/scripts/ops/restore.sh" "$BK"
check "restored link equals the original (Thai URL intact)" node -e "
const {MongoClient}=require('$REPO/node_modules/mongodb');
(async()=>{const c=await MongoClient.connect('$BURI');
const a=await c.db('shortlink_prod').collection('links').countDocuments(),b=await c.db('shortlink_restore_check').collection('links').findOne({code:'rehearsal'});
const ia=(await c.db('shortlink_prod').collection('links').indexes()).length,ib=(await c.db('shortlink_restore_check').collection('links').indexes()).length;
process.exit(a>=1&&b&&b.originalUrl==='https://example.com/ทดสอบ'&&ia===ib?0:1)})().catch(e=>{console.error(e.message);process.exit(2)})"
check "app user cannot touch another database" node -e "
const {MongoClient}=require('$REPO/node_modules/mongodb');
(async()=>{const c=await MongoClient.connect('mongodb://shortlink_app:'+require('fs').readFileSync('$E/mongo-app.pass','utf8').trim()+'@127.0.0.1:$MP/shortlink_prod?authSource=admin');try{await c.db('shortlink_other').collection('x').insertOne({a:1});process.exit(1)}catch(e){process.exit(e.code===13?0:2)}})().catch(()=>process.exit(3))"

# ---- 7) switch version -> rollback, failed release rolls itself back --------------------------------------------
check "switch to a second release" incwd bash "$T/clone/scripts/selfhost/release.sh" switch "${R1}-copy2"
check "current points at the second release" bash -c "[ \"\$(basename \"\$(readlink '$O/current')\")\" = '${R1}-copy2' ]"
check "rollback returns to the first release (healthy)" incwd bash "$T/clone/scripts/selfhost/release.sh" rollback
check "current points at the first release again" bash -c "[ \"\$(basename \"\$(readlink '$O/current')\")\" = '$R1' ]"
if incwd bash "$T/clone/scripts/selfhost/release.sh" switch "${R1}-broken" >"$T/last.out" 2>&1; then bad "a broken release is refused"; else
  grep -q "health check FAILED" "$T/last.out" && grep -q "rolled back to $R1" "$T/last.out" && [ "$(basename "$(readlink "$O/current")")" = "$R1" ] && ok "a broken release fails health and rolls back by itself" || { bad "broken release did not roll back cleanly"; cat "$T/last.out"; }
fi
check "gc keeps current + previous + newest 3" incwd bash "$T/clone/scripts/selfhost/release.sh" gc
check "after all that the site still answers" bash -c "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$WP/api/v1/health | grep -qx 200"

# ---- 7b) local-only mode: usable here, refused through a public name, and the tunnel check says no -----------------
CP() { env SHORTLINK_ROOT="$O" WEB_PORT=$WP PUBLIC_HOST=short.rehearsal.invalid WAIT=20 bash "$REPO/scripts/selfhost/check-public.sh"; }
st() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$@"; }
api_up() { for _ in $(seq 1 30); do [ "$(st "http://127.0.0.1:$AP/api/v1/health")" = 200 ] && return 0; sleep 1; done; return 1; }
check "check-public allows a release with the protections on" CP
cp "$E/api.env" "$E/api.env.full"
sed -i 's#^TURNSTILE_SECRET=.*#TURNSTILE_SECRET=CHANGE_ME#' "$E/api.env"
check "the API refuses to start with CHANGE_ME and names the variable" bash -c "set -a; . '$E/api.env'; set +a; cd '$O/current'; ! timeout 20 node apps/api/dist/main.js >'$T/cm.log' 2>&1 && grep -q 'TURNSTILE_SECRET still has the example value' '$T/cm.log'"
sed -i 's#^LOCAL_ONLY_MODE=.*#LOCAL_ONLY_MODE=true#' "$E/api.env"
check "local-only mode refuses a public APP_URL" bash -c "set -a; . '$E/api.env'; set +a; cd '$O/current'; ! timeout 20 node apps/api/dist/main.js >'$T/cm.log' 2>&1 && grep -q 'APP_URL must be a loopback address' '$T/cm.log'"
sed -i -E "s#^(APP_URL|API_URL)=.*#\\1=http://127.0.0.1:$WP#" "$E/api.env"
"$T/restart.sh" api
check "local-only mode starts without the two keys" api_up
check "local-only mode answers on 127.0.0.1 and refuses the public name" bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$WP/api/v1/health)\" = 200 ] && [ \"\$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: short.rehearsal.invalid' http://127.0.0.1:$WP/rehearsal)\" = 403 ]"
if CP >"$T/last.out" 2>&1; then bad "check-public refuses local-only mode (API)"; else grep -q 'LOCAL_ONLY_MODE=true' "$T/last.out" && ok "check-public refuses local-only mode (API)" || { bad "check-public refuses local-only mode (API)"; cat "$T/last.out"; }; fi
sed -i 's#mode=public#mode=local-only#' "$O/current/RELEASE"
if CP >"$T/last.out" 2>&1; then bad "check-public refuses a local-only web build"; else grep -q 'running web build' "$T/last.out" && ok "check-public refuses a local-only web build" || { bad "check-public refuses a local-only web build"; cat "$T/last.out"; }; fi
sed -i 's#mode=local-only#mode=public#' "$O/current/RELEASE"; cp "$E/api.env.full" "$E/api.env"; "$T/restart.sh" api
check "protections back on: the site may go public again" bash -c "for _ in \$(seq 1 30); do [ \"\$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$AP/api/v1/health)\" = 200 ] && break; sleep 1; done; SHORTLINK_ROOT='$O' WEB_PORT=$WP PUBLIC_HOST=short.rehearsal.invalid WAIT=5 bash '$REPO/scripts/selfhost/check-public.sh'"

# ---- 7c) open to the public without the two keys: only when API and web build both say so -------------------------
REFUSED() { if CP >"$T/last.out" 2>&1; then bad "$1"; else grep -q "$2" "$T/last.out" && ok "$1" || { bad "$1"; cat "$T/last.out"; }; fi; }
sed -i -E "s#^(TURNSTILE_SECRET|SAFE_BROWSING_API_KEY)=.*#\\1=CHANGE_ME#; s#^PUBLIC_WITHOUT_KEYS=.*#PUBLIC_WITHOUT_KEYS=true#; s#^MAIL_PROVIDER=.*#MAIL_PROVIDER=none#" "$E/api.env"
"$T/restart.sh" api
check "PUBLIC_WITHOUT_KEYS starts on a public APP_URL without the two keys" api_up
REFUSED "check-public refuses a normal web build on an API without keys" 'web build has CAPTCHA on'
sed -i 's#mode=public email=on#mode=public-without-keys email=on#' "$O/current/RELEASE"
REFUSED "check-public refuses a web build that expects email when the API sends none" 'web build has email on'
sed -i 's#email=on#email=off#' "$O/current/RELEASE"
check "check-public allows it when both sides agree" CP
reg() { curl -s -o /dev/null -m 10 -w '%{http_code}' -H 'Host: short.rehearsal.invalid' -H "Origin: $(sed -n 's/^APP_URL=//p' "$E/api.env")" -H "X-Forwarded-For: $1" -H 'content-type: application/json' -d "{\"email\":\"$2@example.com\",\"password\":\"rehearsal-pass-1\",\"name\":\"R\",\"captchaToken\":\"x\"}" "http://127.0.0.1:$WP/api/v1/auth/register"; }
got="$(reg 203.0.113.7 r1) $(reg 203.0.113.7 r2) $(reg 203.0.113.7 r3) $(reg 203.0.113.7 r4) $(reg 203.0.113.8 r5)"
[ "$got" = "201 201 201 429 201" ] && ok "the 4th sign-up in an hour from one visitor IP is refused, another IP is not" || bad "sign-up limit per visitor IP: $got"
sed -i 's#mode=public-without-keys email=off#mode=public email=on#' "$O/current/RELEASE"; cp "$E/api.env.full" "$E/api.env"; "$T/restart.sh" api; api_up
check "without the choice the protections are required again" CP

# ---- 8) systemd units -------------------------------------------------------------------------------------------
mkdir -p "$T/units"
for f in "$REPO"/deploy/selfhost/systemd/*; do sed "s#/opt/shortlink#$O#g" "$f" >"$T/units/$(basename "$f")"; done
check "systemd-analyze verify: all units clean" bash -c "cd '$T/units' && systemd-analyze verify ./*.service ./*.timer ./*.target 2>&1 | tee /dev/stderr | wc -l | grep -qx 0"
check "machine DNS goes through a loopback resolver (allowed by IPAddressAllow=localhost) and resolves" bash -c "grep -E '^nameserver' /etc/resolv.conf | grep -vqE ' 127\\.' && exit 1; getent hosts github.com >/dev/null"
check "systemd-analyze security --offline: every unit evaluates" bash -c "cd '$T/units' && systemd-analyze security --offline=true --no-pager ./shortlink-*.service >'$T/security.txt' 2>&1 && grep -c 'Overall exposure level' '$T/security.txt' | grep -qx 6"
grep -E "Overall exposure level" "$T/security.txt" | sed 's/^[^A-Za-z→]*//' | sed 's/^/      /' || true
check "backup timer next runs are valid (03:30 Asia/Bangkok)" bash -c "systemd-analyze calendar '*-*-* 03:30:00 Asia/Bangkok' | grep -q 'Next elapse'"
check "units have no port 27017 / 6379 and no 0.0.0.0" bash -c "! grep -rnE '27017|:6379|(^|[^0-9.])0\\.0\\.0\\.0' '$REPO/deploy/selfhost' | grep -vE '^[^:]+:[0-9]+:\\s*#'"

echo "--- $pass passed, $fail failed"
[ "$fail" = 0 ]
