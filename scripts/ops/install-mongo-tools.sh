#!/usr/bin/env bash
# Downloads the official MongoDB Database Tools (mongodump/mongorestore) into .tools/mongotools
# (git-ignored) and verifies the SHA-256 pinned below. Prints the bin directory.
set -euo pipefail
VERSION="100.20.1"
SHA256="2d56bb351383f7a42ffb866666631da8b7bcd82503b273e0c16d3be201ad12c1" # ubuntu2204-x86_64 .tgz
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="$ROOT/.tools/mongotools"
BIN="$DIR/mongodb-database-tools-ubuntu2204-x86_64-$VERSION/bin"
if [ -x "$BIN/mongodump" ]; then echo "$BIN"; exit 0; fi
if command -v mongodump >/dev/null 2>&1 && command -v mongorestore >/dev/null 2>&1; then
  dirname "$(command -v mongodump)"; exit 0
fi
case "$(uname -s)-$(uname -m)" in Linux-x86_64) ;; *) echo "only linux-x86_64 is pinned; install the MongoDB Database Tools yourself" >&2; exit 1 ;; esac
mkdir -p "$DIR" && cd "$DIR"
TGZ="mongodb-database-tools-ubuntu2204-x86_64-$VERSION.tgz"
curl -fsSL -o "$TGZ" "https://fastdl.mongodb.org/tools/db/$TGZ"
echo "$SHA256  $TGZ" | sha256sum -c - >&2
tar xzf "$TGZ"
echo "$BIN"
