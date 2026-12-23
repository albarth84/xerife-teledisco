#!/bin/sh
# Compila o T-Disk para Mac (Apple Silicon e Intel) neste Mac e envia para a release da versão atual no GitHub.
# A release é criada pela action de Windows (tag v*); se ainda não existir, este script cria.
# Precisa de: src/chave-api.dat (node build/definir-chave.js), vendor/rclone e vendor/restic (sh build/baixar-*-mac.sh) e gh logado.
# Uso: sh build/publicar-mac.sh
set -e
cd "$(dirname "$0")/.."
V=$(node -p "require('./package.json').version")
TAG="v$V"
REPO=$(node -p "(/github\.com[/:]([^/]+\/[^/.#]+)/.exec(require('./package.json').repository.url) || [])[1]")
node -e "if (!require('./src/chave-api').lerChaveEmbutida()) { console.error('Falta a chave: node build/definir-chave.js <api_id> <api_hash>'); process.exit(1); }"
test -x vendor/rclone || sh build/baixar-rclone-mac.sh
test -x vendor/restic || sh build/baixar-restic-mac.sh
NOTE=$(mktemp); node build/note-versione.js "$V" > "$NOTE"
[ "$(git rev-parse HEAD)" = "$(git rev-parse "$TAG^{commit}" 2>/dev/null)" ] || { echo "O código atual não é o da tag $TAG"; exit 1; }
# fora do iCloud Drive: o iCloud põe atributos nos arquivos e a assinatura falha
OUT="${TMPDIR:-/tmp}/t-disk-dist-$V"
rm -rf "$OUT"
npx electron-builder --mac dmg zip --arm64 --x64 --publish never -c.directories.output="$OUT"
for A in "$OUT/mac-arm64/T-Disk.app" "$OUT/mac/T-Disk.app"; do
  codesign --verify --deep "$A"
  test -x "$A/Contents/Resources/vendor/rclone" && test -x "$A/Contents/Resources/vendor/restic"
done
gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1 || gh release create "$TAG" --repo "$REPO" --title "T-Disk $V" --notes-file "$NOTE"
for F in "$OUT"/T-Disk-"$V"-mac-*.dmg "$OUT"/T-Disk-"$V"-mac-*.zip; do
  for i in 1 2 3; do gh release upload "$TAG" "$F" --repo "$REPO" --clobber && break; echo "falhou, tentando de novo ($i)"; sleep 5; done
done
gh release view "$TAG" --repo "$REPO" --json assets --jq '.assets[].name'
