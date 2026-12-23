#!/bin/sh
# Baixa o restic oficial para macOS (Apple Silicon + Intel), confere o SHA-256 e junta num binário universal em vendor/restic.
# Uso: sh build/baixar-restic-mac.sh
set -e
cd "$(dirname "$0")/.."
V=0.20.0
TMP=$(mktemp -d)
B="https://github.com/restic/restic/releases/download/v$V"
curl -fsSL -o "$TMP/SOMAS" "$B/SHA256SUMS"
for A in arm64 amd64; do
  F="restic_${V}_darwin_$A.bz2"
  curl -fsSL -o "$TMP/$F" "$B/$F"
  (cd "$TMP" && grep " $F\$" SOMAS | shasum -a 256 -c -s)
  bunzip2 "$TMP/$F"
done
mkdir -p vendor
lipo -create "$TMP/restic_${V}_darwin_arm64" "$TMP/restic_${V}_darwin_amd64" -output vendor/restic
chmod +x vendor/restic
xattr -c vendor/restic 2>/dev/null || true
rm -rf "$TMP"
vendor/restic version
