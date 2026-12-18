#!/usr/bin/env bash
# 🔒 ROOT STEPS of the self-host plan, in one idempotent script. NOT run by anything automatically.
#   sudo scripts/selfhost/setup-system.sh            # prints the plan only, changes nothing
#   sudo scripts/selfhost/setup-system.sh --apply    # does it (only after the owner approved docs/SELF-HOST.md)
# Does: user+group `shortlink` (no login), folders, binaries (as that user), config + generated secrets in
# /etc/shortlink (mode 640/600), systemd units, journal namespace, sudoers for the release script, daemon-reload.
# Does NOT: start or enable anything, touch DNS, cloudflared, port 27017 or any other service.
set -euo pipefail
APPLY=0; [ "${1:-}" = "--apply" ] && APPLY=1
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd / # the caller may stand in a folder the user `shortlink` cannot read (e.g. under /var/lib/openbot): git and node would fail there
SRC_URL="https://github.com/chankitcoin/shortlink.git"
step() { echo "• $*"; }
run() { if [ "$APPLY" = 1 ]; then "$@"; fi; }
[ "$APPLY" = 0 ] || [ "$(id -u)" = 0 ] || { echo "--apply needs root (sudo)" >&2; exit 1; }
echo "Plan (nothing changes without --apply):"

step "create system group + user 'shortlink' (home /var/lib/shortlink, shell nologin)"
run bash -c 'getent group shortlink >/dev/null || groupadd --system shortlink
             id shortlink >/dev/null 2>&1 || useradd --system --gid shortlink --home-dir /var/lib/shortlink --no-create-home --shell /usr/sbin/nologin shortlink'

step "create folders: /opt/shortlink/{releases,vendor,bin,cache,src}, /etc/shortlink (root:shortlink 750), /var/lib/shortlink/{mongo,redis,backups} (shortlink 700)"
run bash -c 'install -d -o shortlink -g shortlink -m 755 /opt/shortlink /opt/shortlink/releases /opt/shortlink/vendor /opt/shortlink/bin /opt/shortlink/cache /opt/shortlink/src
             install -d -o root -g shortlink -m 750 /etc/shortlink
             install -d -o shortlink -g shortlink -m 750 /var/lib/shortlink
             install -d -o shortlink -g shortlink -m 700 /var/lib/shortlink/mongo /var/lib/shortlink/redis /var/lib/shortlink/backups'

step "clone the public repo into /opt/shortlink/src as user shortlink (read-only https, no token)"
run bash -c "[ -d /opt/shortlink/src/.git ] || runuser -u shortlink -- git clone -q $SRC_URL /opt/shortlink/src"

step "install pinned MongoDB / Redis / tools with checksums (as user shortlink; compiles Redis, a few minutes)"
run runuser -u shortlink -- /opt/shortlink/src/scripts/selfhost/install-binaries.sh --prefix /opt/shortlink

step "render /etc/shortlink/mongod.conf and redis.conf from deploy/selfhost/conf (ports 27480 / 6480)"
run bash -c "$REPO/scripts/selfhost/render-config.sh /etc/shortlink >/dev/null; chown root:shortlink /etc/shortlink/*.conf; chmod 640 /etc/shortlink/*.conf"

step "generate secrets that do not exist yet (openssl rand): redis-auth.conf, mongo-admin.pass, mongo-app.pass, mongo-backup.pass, backup.pass (600), backup.env"
step "write api.env, backup.env (root only, 600) and web.env (640) from the examples with the generated values filled in; admin/app/backup Mongo passwords root only (600)"
step "   left as CHANGE_ME for the owner: TURNSTILE_SECRET, SAFE_BROWSING_API_KEY, NEXT_PUBLIC_TURNSTILE_SITE_KEY (the API refuses to start until set; without keys see "Local-only mode" in docs/SELF-HOST.md)"
if [ "$APPLY" = 1 ]; then
  umask 077
  gen() { openssl rand -hex 24; }
  [ -f /etc/shortlink/mongo-admin.pass ] || gen >/etc/shortlink/mongo-admin.pass
  [ -f /etc/shortlink/mongo-app.pass ]   || gen >/etc/shortlink/mongo-app.pass
  [ -f /etc/shortlink/mongo-backup.pass ] || gen >/etc/shortlink/mongo-backup.pass
  [ -f /etc/shortlink/backup.pass ]      || gen >/etc/shortlink/backup.pass
  [ -f /etc/shortlink/redis.pass ]       || gen >/etc/shortlink/redis.pass
  [ -f /etc/shortlink/redis-auth.conf ]  || echo "requirepass $(cat /etc/shortlink/redis.pass)" >/etc/shortlink/redis-auth.conf
  if [ ! -f /etc/shortlink/api.env ]; then
    sed -e "s#shortlink_app:CHANGE_ME#shortlink_app:$(cat /etc/shortlink/mongo-app.pass)#" \
        -e "s#redis://:CHANGE_ME#redis://:$(cat /etc/shortlink/redis.pass)#" \
        -e "s#^JWT_ACCESS_SECRET=.*#JWT_ACCESS_SECRET=$(openssl rand -hex 32)#" \
        -e "s#^REFRESH_TOKEN_SECRET=.*#REFRESH_TOKEN_SECRET=$(openssl rand -hex 32)#" \
        -e "s#^IP_HASH_SECRET=.*#IP_HASH_SECRET=$(openssl rand -hex 32)#" \
        "$REPO/deploy/selfhost/env/api.env.example" >/etc/shortlink/api.env
  fi
  [ -f /etc/shortlink/backup.env ] || echo "MONGODB_URI=mongodb://shortlink_backup:$(cat /etc/shortlink/mongo-backup.pass)@127.0.0.1:27480/shortlink_prod?authSource=admin" >/etc/shortlink/backup.env
  [ -f /etc/shortlink/web.env ] || cp "$REPO/deploy/selfhost/env/web.env.example" /etc/shortlink/web.env
  # Only what a unit really needs is readable by user shortlink; the rest is root only (units also hide folders, see systemd/*.service).
  chown root:root /etc/shortlink/api.env /etc/shortlink/backup.env /etc/shortlink/mongo-admin.pass /etc/shortlink/mongo-app.pass /etc/shortlink/mongo-backup.pass /etc/shortlink/redis.pass
  chmod 600 /etc/shortlink/api.env /etc/shortlink/backup.env /etc/shortlink/mongo-admin.pass /etc/shortlink/mongo-app.pass /etc/shortlink/mongo-backup.pass /etc/shortlink/redis.pass
  chown root:shortlink /etc/shortlink/web.env /etc/shortlink/redis-auth.conf; chmod 640 /etc/shortlink/web.env /etc/shortlink/redis-auth.conf
  chown shortlink:shortlink /etc/shortlink/backup.pass; chmod 600 /etc/shortlink/backup.pass
fi

step "install systemd units to /etc/systemd/system, journal namespace config, sudoers drop-in (checked with visudo -cf)"
run bash -c "install -m 644 $REPO/deploy/selfhost/systemd/* /etc/systemd/system/
             install -m 644 $REPO/deploy/selfhost/journald/journald@shortlink.conf /etc/systemd/journald@shortlink.conf
             install -m 440 $REPO/deploy/selfhost/sudoers/shortlink-release /etc/sudoers.d/shortlink-release
             visudo -cf /etc/sudoers.d/shortlink-release || { rm -f /etc/sudoers.d/shortlink-release; exit 1; }
             systemctl daemon-reload"
echo "Done. Nothing is started. Next (see docs/SELF-HOST.md): build the first release, start mongod+redis, bootstrap-mongo FROM that release (as root), switch, start api+web."
