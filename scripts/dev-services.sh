#!/usr/bin/env bash
# Docker-free dev services: project-local mongod + redis-server on NON-default ports.
# Usage: scripts/dev-services.sh [setup|start|stop|status]
# Never uses system MongoDB (27017) or Redis (6379).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
D="$ROOT/.dev"
MONGO_PORT="${DEV_MONGO_PORT:-27018}"
REDIS_PORT="${DEV_REDIS_PORT:-6380}"
MONGO_VER=7.0.14
REDIS_VER=7.2.7
MONGO_DIR="$D/mongodb-linux-x86_64-ubuntu2204-$MONGO_VER"
REDIS_DIR="$D/redis-$REDIS_VER"

if [ "$MONGO_PORT" = 27017 ] || [ "$REDIS_PORT" = 6379 ]; then
  echo "Refusing default ports 27017/6379 (reserved for the host system)." >&2; exit 1
fi

setup() {
  mkdir -p "$D/mongo-data" "$D/redis-data" "$D/dl"
  if [ ! -x "$MONGO_DIR/bin/mongod" ]; then
    curl -fL "https://fastdl.mongodb.org/linux/mongodb-linux-x86_64-ubuntu2204-$MONGO_VER.tgz" -o "$D/dl/mongo.tgz"
    tar -xzf "$D/dl/mongo.tgz" -C "$D"
  fi
  if [ ! -x "$REDIS_DIR/src/redis-server" ]; then
    curl -fL "https://download.redis.io/releases/redis-$REDIS_VER.tar.gz" -o "$D/dl/redis.tgz"
    tar -xzf "$D/dl/redis.tgz" -C "$D"
    make -C "$REDIS_DIR" -j"$(nproc)" >/dev/null
  fi
}
start() {
  setup
  "$MONGO_DIR/bin/mongod" --dbpath "$D/mongo-data" --port "$MONGO_PORT" --bind_ip 127.0.0.1 \
    --fork --logpath "$D/mongod.log" --pidfilepath "$D/mongod.pid"
  "$REDIS_DIR/src/redis-server" --port "$REDIS_PORT" --bind 127.0.0.1 --dir "$D/redis-data" \
    --daemonize yes --pidfile "$D/redis.pid" --logfile "$D/redis.log"
  echo "MONGODB_URI=mongodb://127.0.0.1:$MONGO_PORT/shortlink_dev"
  echo "REDIS_URL=redis://127.0.0.1:$REDIS_PORT"
}
stop() {
  for f in mongod redis; do
    [ -f "$D/$f.pid" ] && kill "$(cat "$D/$f.pid")" 2>/dev/null && echo "stopped $f" || true
  done
}
status() {
  for f in mongod redis; do
    if [ -f "$D/$f.pid" ] && kill -0 "$(cat "$D/$f.pid")" 2>/dev/null; then echo "$f: running"; else echo "$f: stopped"; fi
  done
}
"${1:-status}"
