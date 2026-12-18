#!/usr/bin/env bash
# Installs the pinned MongoDB server, MongoDB Database Tools and Redis into <prefix>/vendor and links them in
# <prefix>/bin. Every download is checked against the SHA-256 written below before it is unpacked.
#
#   scripts/selfhost/install-binaries.sh [--prefix /opt/shortlink] [--cache DIR]
#
# Needs: curl, tar, make, gcc (Redis is compiled from the official source tarball, a few minutes).
# Env: SKIP_REDIS_BUILD=1 verifies + unpacks Redis but does not compile (used by the rehearsal).
#      OFFLINE=1 never downloads: a missing or damaged cached file is an error.
# Writes only under <prefix> and <cache>. No sudo inside: run it as the user that owns <prefix>.
set -euo pipefail

MONGO_VERSION="7.0.50"
MONGO_FILE="mongodb-linux-x86_64-ubuntu2204-$MONGO_VERSION.tgz"
MONGO_URL="https://fastdl.mongodb.org/linux/$MONGO_FILE"
MONGO_SHA256="20e41e252946c63f97edbf111d7d19b1c9cde3dcce52c8228226bb5b7cacd729" # = MongoDB .tgz.sha256 and current.json # = MongoDB's own .tgz.sha256
TOOLS_VERSION="100.20.1"
TOOLS_FILE="mongodb-database-tools-ubuntu2204-x86_64-$TOOLS_VERSION.tgz"
TOOLS_URL="https://fastdl.mongodb.org/tools/db/$TOOLS_FILE"
TOOLS_SHA256="2d56bb351383f7a42ffb866666631da8b7bcd82503b273e0c16d3be201ad12c1"
REDIS_VERSION="7.2.17"
REDIS_FILE="redis-$REDIS_VERSION.tar.gz"
REDIS_URL="https://download.redis.io/releases/$REDIS_FILE"
REDIS_SHA256="07c679c013fd82513299733bddf91999bbbc830351ec9ea985a533b09a595d76" # = redis/redis-hashes # = redis/redis-hashes

prefix=/opt/shortlink
cache=""
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix="$2"; shift 2 ;;
    --cache) cache="$2"; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
prefix="$(realpath -m "$prefix")"; [ -z "$cache" ] || cache="$(realpath -m "$cache")"
cd / # may be started from a folder user `shortlink` cannot read
case "$(uname -s)-$(uname -m)" in Linux-x86_64) ;; *) echo "only linux x86_64 is pinned" >&2; exit 1 ;; esac
cache="${cache:-$prefix/cache}"
mkdir -p "$prefix/vendor" "$prefix/bin" "$cache"

fetch() { # url file sha
  local url="$1" file="$cache/$2" sha="$3"
  if [ ! -f "$file" ] || ! echo "$sha  $file" | sha256sum -c - >/dev/null 2>&1; then
    rm -f "$file"
    [ -z "${OFFLINE:-}" ] || { echo "CHECKSUM MISMATCH or missing: $2 (OFFLINE=1, not downloading)" >&2; exit 1; }
    curl -fsSL --retry 3 -o "$file" "$url"
  fi
  echo "$sha  $file" | sha256sum -c - >&2 || { echo "CHECKSUM MISMATCH for $2, refusing to unpack" >&2; rm -f "$file"; exit 1; }
}

fetch "$MONGO_URL" "$MONGO_FILE" "$MONGO_SHA256"
fetch "$TOOLS_URL" "$TOOLS_FILE" "$TOOLS_SHA256"
fetch "$REDIS_URL" "$REDIS_FILE" "$REDIS_SHA256"

[ -d "$prefix/vendor/mongodb-$MONGO_VERSION" ] || {
  mkdir -p "$prefix/vendor/mongodb-$MONGO_VERSION"
  tar xzf "$cache/$MONGO_FILE" -C "$prefix/vendor/mongodb-$MONGO_VERSION" --strip-components=1
}
[ -d "$prefix/vendor/mongo-tools-$TOOLS_VERSION" ] || {
  mkdir -p "$prefix/vendor/mongo-tools-$TOOLS_VERSION"
  tar xzf "$cache/$TOOLS_FILE" -C "$prefix/vendor/mongo-tools-$TOOLS_VERSION" --strip-components=1
}
if [ ! -d "$prefix/vendor/redis-$REDIS_VERSION" ]; then
  mkdir -p "$prefix/vendor/redis-$REDIS_VERSION"
  tar xzf "$cache/$REDIS_FILE" -C "$prefix/vendor/redis-$REDIS_VERSION" --strip-components=1
fi
if [ -z "${SKIP_REDIS_BUILD:-}" ] && [ ! -x "$prefix/vendor/redis-$REDIS_VERSION/src/redis-server" ]; then
  (cd "$prefix/vendor/redis-$REDIS_VERSION" && nice -n 10 make -j2 BUILD_TLS=no >/dev/null)
fi

ln -sfn "$prefix/vendor/mongodb-$MONGO_VERSION/bin/mongod" "$prefix/bin/mongod"
ln -sfn "$prefix/vendor/mongo-tools-$TOOLS_VERSION/bin/mongodump" "$prefix/bin/mongodump"
ln -sfn "$prefix/vendor/mongo-tools-$TOOLS_VERSION/bin/mongorestore" "$prefix/bin/mongorestore"
if [ -x "$prefix/vendor/redis-$REDIS_VERSION/src/redis-server" ]; then
  ln -sfn "$prefix/vendor/redis-$REDIS_VERSION/src/redis-server" "$prefix/bin/redis-server"
  ln -sfn "$prefix/vendor/redis-$REDIS_VERSION/src/redis-cli" "$prefix/bin/redis-cli"
fi
echo "installed under $prefix: mongod $MONGO_VERSION, tools $TOOLS_VERSION, redis $REDIS_VERSION"
