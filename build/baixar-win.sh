#!/bin/bash
# Scarica in vendor/ i programmi che accompagnano la versione Windows (rclone, restic, WinFsp)
set -euo pipefail
cd "$(dirname "$0")/.."; T=$(mktemp -d); R=0.20.0; B=https://github.com/restic/restic/releases/download/v$R; Z=restic_${R}_windows_amd64.zip
curl -fsSL -o "$T/rclone.zip" https://downloads.rclone.org/rclone-current-windows-amd64.zip
curl -fsSL -o "$T/$Z" "$B/$Z"; (cd "$T"; curl -fsSL "$B/SHA256SUMS" | grep " $Z\$" | sha256sum -c)
W=$(cygpath -w "$T")
pwsh -NoProfile -Command "Expand-Archive -Force '$W\\rclone.zip' '$W\\rc'; Expand-Archive -Force '$W\\$Z' '$W\\rs'"
cp "$T"/rc/*/rclone.exe vendor/rclone.exe; cp "$T"/rs/*.exe vendor/restic.exe
rm -f vendor/winfsp.msi; gh release download --repo winfsp/winfsp --pattern "*.msi" --output vendor/winfsp.msi
test -s vendor/rclone.exe && test -s vendor/restic.exe && test -s vendor/winfsp.msi && ls -l vendor
