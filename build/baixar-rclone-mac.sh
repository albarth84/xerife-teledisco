#!/bin/sh
# Baixa o rclone oficial para macOS (Apple Silicon + Intel) e junta num binário universal em vendor/rclone.
# Uso: sh build/baixar-rclone-mac.sh
set -e
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
for A in arm64 amd64; do
  curl -fsSL -o "$TMP/$A.zip" "https://downloads.rclone.org/rclone-current-osx-$A.zip"
  unzip -q -o "$TMP/$A.zip" -d "$TMP/$A"
done
mkdir -p vendor
lipo -create "$TMP"/arm64/*/rclone "$TMP"/amd64/*/rclone -output vendor/rclone
chmod +x vendor/rclone
xattr -c vendor/rclone 2>/dev/null || true
rm -rf "$TMP"
vendor/rclone version | head -1
