#!/bin/sh
# Gera assets/icon.icns (ícone do app no Mac) a partir de assets/icon.png. Uso: sh build/gerar-icns-mac.sh
set -e
cd "$(dirname "$0")/.."
D=$(mktemp -d)/icon.iconset
mkdir -p "$D"
for s in 16 32 128 256 512; do
  sips -z $s $s assets/icon.png --out "$D/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2)); [ $d -le 512 ] && sips -z $d $d assets/icon.png --out "$D/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$D" -o assets/icon.icns
echo assets/icon.icns
