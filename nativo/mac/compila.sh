#!/bin/bash
# Compila o app nativo do Mac (Swift + motor em Node) sem Xcode: sh nativo/mac/compila.sh [arm64|x64] [pasta]
# Assina "ad hoc"; com TDISK_ASSINATURA="nome do certificado" usa esse certificado.
set -euo pipefail
cd "$(dirname "$0")/../.."
A="${1:-arm64}"; OUT="${2:-${TMPDIR%/}/t-disk-nativo}"; V=$(node -p "require('./package.json').version"); NODE=22.21.1
SW=$([ "$A" = arm64 ] && echo arm64 || echo x86_64)
# o SwiftUI dos SDKs 27 usa macros que só vêm no Xcode completo
SDK=$(ls -d "$(xcode-select -p)"/SDKs/MacOSX26*.sdk 2>/dev/null | sort -V | tail -1 || true); SDK=${SDK:-$(xcrun --show-sdk-path)}
APP="$OUT/$A/T-Disk.app"; R="$APP/Contents/Resources"; X="$APP/Contents/PlugIns/Nuvem.appex"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$R/motor/nativo" "$R/vendor" "$X/Contents/MacOS" "$OUT/cache"
F="-O -sdk $SDK -swift-version 5 -target $SW-apple-macosx14.0 -parse-as-library"
swiftc $F nativo/mac/app/*.swift -o "$APP/Contents/MacOS/T-Disk"
swiftc $F -application-extension -module-name Nuvem nativo/mac/nuvem/Nuvem.swift -Xlinker -e -Xlinker _NSExtensionMain -o "$X/Contents/MacOS/Nuvem"
# motor: Node oficial (SHA-256 conferido) + código e dependências
N="node-v$NODE-darwin-$A"
if [ ! -x "$OUT/cache/$N/bin/node" ]; then
  curl -fsSL -o "$OUT/cache/$N.tar.gz" "https://nodejs.org/dist/v$NODE/$N.tar.gz"
  (cd "$OUT/cache" && curl -fsSL "https://nodejs.org/dist/v$NODE/SHASUMS256.txt" | grep " $N.tar.gz\$" | shasum -a 256 -c -s && tar -xzf "$N.tar.gz" "$N/bin/node" "$N/LICENSE" && rm "$N.tar.gz")
fi
cp "$OUT/cache/$N/bin/node" "$R/motor/node"; strip -x "$R/motor/node" 2>/dev/null || true; cp "$OUT/cache/$N/LICENSE" "$R/motor/LICENSE-node.txt"
cp nativo/nucleo.js nativo/segredos.js "$R/motor/nativo/"; cp -R src "$R/motor/src"; cp package.json package-lock.json "$R/motor/"
(cd "$R/motor" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent && rm -f package-lock.json node_modules/.package-lock.json && find node_modules \( -name "*.map" -o -name "*.d.ts" -o -name "*.md" \) -type f -delete)
for b in rclone restic; do lipo "vendor/$b" -thin "$SW" -output "$R/vendor/$b" 2>/dev/null || cp "vendor/$b" "$R/vendor/$b"; chmod 755 "$R/vendor/$b"; done
cp vendor/LICENSE-rclone.txt vendor/LICENSE-restic.txt "$R/vendor/"; cp assets/icon.icns "$R/icon.icns"
plist() { printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>%s</dict></plist>\n' "$1"; }
comum="<key>CFBundleShortVersionString</key><string>$V</string><key>CFBundleVersion</key><string>$V</string><key>LSMinimumSystemVersion</key><string>14.0</string><key>CFBundleInfoDictionaryVersion</key><string>6.0</string>"
plist "$comum<key>CFBundleIdentifier</key><string>tech.xerife.teledisco</string><key>CFBundleName</key><string>T-Disk</string><key>CFBundleExecutable</key><string>T-Disk</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleIconFile</key><string>icon</string><key>LSApplicationCategoryType</key><string>public.app-category.utilities</string><key>NSHighResolutionCapable</key><true/><key>CFBundleAllowMixedLocalizations</key><true/><key>CFBundleLocalizations</key><array><string>it</string><string>en</string></array>" > "$APP/Contents/Info.plist"
plist "$comum<key>CFBundleIdentifier</key><string>tech.xerife.teledisco.nuvem</string><key>CFBundleName</key><string>Nuvem</string><key>CFBundleDisplayName</key><string>T-Disk</string><key>CFBundleExecutable</key><string>Nuvem</string><key>CFBundlePackageType</key><string>XPC!</string><key>LSUIElement</key><true/><key>NSExtension</key><dict><key>NSExtensionAttributes</key><dict/><key>NSExtensionPointIdentifier</key><string>com.apple.FinderSync</string><key>NSExtensionPrincipalClass</key><string>Nuvem.Nuvem</string></dict>" > "$X/Contents/Info.plist"
E="$OUT/nuvem.entitlements"; plist "<key>com.apple.security.app-sandbox</key><true/><key>com.apple.security.temporary-exception.files.home-relative-path.read-only</key><array><string>/Library/Application Support/Xerife TeleDisco/</string></array>" > "$E"
xattr -cr "$APP"; S="${TDISK_ASSINATURA:--}"
for b in "$R/motor/node" "$R/vendor/rclone" "$R/vendor/restic"; do codesign -f -s "$S" "$b" 2>/dev/null; done
codesign -f -s "$S" --entitlements "$E" "$X" 2>/dev/null; codesign -f -s "$S" "$APP" 2>/dev/null
codesign --verify --deep --strict "$APP"; [ "$(uname -m)" != "$SW" ] || "$R/motor/node" -e 'process.exit(0)' # si può avviare solo sul suo processore
du -sh "$APP" | cut -f1
