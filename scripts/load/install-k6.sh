#!/usr/bin/env bash
# Downloads the official k6 release into .tools/k6 (git-ignored) and verifies its SHA-256.
# The expected hash is pinned here AND compared with the checksums file from the same release.
set -euo pipefail
VERSION="v2.4.0"
SHA256="5a5ecf23529ccf93135bc7e5b0c1cd5126ecf5f2672e22eed1556a0ab74abb87" # k6-v2.4.0-linux-amd64.tar.gz
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="$ROOT/.tools/k6"
BIN="$DIR/k6-$VERSION-linux-amd64/k6"
if [ -x "$BIN" ] && "$BIN" version | grep -q "${VERSION#v}"; then echo "$BIN"; exit 0; fi
case "$(uname -s)-$(uname -m)" in Linux-x86_64) ;; *) echo "only linux-amd64 is pinned; install k6 $VERSION yourself" >&2; exit 1 ;; esac
mkdir -p "$DIR" && cd "$DIR"
BASE="https://github.com/grafana/k6/releases/download/$VERSION"
TAR="k6-$VERSION-linux-amd64.tar.gz"
curl -fsSL -o "$TAR" "$BASE/$TAR"
curl -fsSL -o "k6-$VERSION-checksums.txt" "$BASE/k6-$VERSION-checksums.txt"
grep " $TAR\$" "k6-$VERSION-checksums.txt" | grep -q "^$SHA256 " || { echo "pinned hash does not match the release checksums file" >&2; exit 1; }
echo "$SHA256  $TAR" | sha256sum -c - >&2
tar xzf "$TAR"
echo "$BIN"
