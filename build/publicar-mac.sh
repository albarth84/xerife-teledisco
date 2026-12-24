#!/bin/bash
# Compila l'app per Mac (Apple Silicon e Intel) su questo Mac, la aggiunge alla release preparata da GitHub (tag v*) e la pubblica.
# Finché manca un file la release resta una bozza, così gli aggiornamenti non propongono una versione incompleta.
# Servono: src/chave-api.dat, vendor/rclone e vendor/restic (sh build/baixar-*-mac.sh) e gh collegato. Uso: bash build/publicar-mac.sh
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(node -p "require('./package.json').version"); TAG="v$V"
REPO=$(node -p "/github\\.com[/:]([^/]+\\/[^/.#]+)/.exec(require('./package.json').repository.url)[1]")
node -e "if (!require('./src/chave-api').lerChaveEmbutida()) { console.error('Manca la chiave: node build/definir-chave.js <api_id> <api_hash>'); process.exit(1); }"
test -x vendor/rclone || sh build/baixar-rclone-mac.sh
test -x vendor/restic || sh build/baixar-restic-mac.sh
node build/note-versione.js "$V" >/dev/null
[ "$(git rev-parse HEAD)" = "$(git rev-parse "$TAG^{commit}")" ] || { echo "Il codice attuale non è quello del tag $TAG"; exit 1; }
OUT="${TDISK_USCITA:-$HOME/Library/Caches/tdisk-nativo}" # fuori da iCloud Drive: i suoi attributi rompono la firma
for A in arm64 x64; do
  bash nativo/mac/compila.sh "$A" "$OUT"
  T=$(mktemp -d); ditto "$OUT/$A/T-Disk.app" "$T/T-Disk.app"; ln -s /Applications "$T/Applicazioni"
  F="$OUT/T-Disk-$V-mac-$A.dmg"; hdiutil create -quiet -ov -volname "T-Disk $V" -srcfolder "$T" -format ULMO "$F"; hdiutil verify -quiet "$F"
  rm -rf "$T" "$OUT/$A"
  for i in 1 2 3; do gh release upload "$TAG" "$F" --repo "$REPO" --clobber && break; [ $i -lt 3 ] || exit 1; sleep 5; done
done
TUTTI=$(gh release view "$TAG" --repo "$REPO" --json assets --jq '[.assets[]|select(.state=="uploaded")|.name]|join(" ")')
for F in T-Disk.exe T-Disk-Portatile.exe T-Disk-Server.tar.gz "T-Disk-$V-mac-arm64.dmg" "T-Disk-$V-mac-x64.dmg"; do
  case " $TUTTI " in *" $F "*) ;; *) echo "Manca $F: la release resta una bozza"; exit 1 ;; esac
done
gh release edit "$TAG" --repo "$REPO" --draft=false --latest
echo "Pubblicata: $TUTTI"
