#!/bin/bash
# Prepara o backup restic neste computador Linux. Uso: installa.sh <arquivo com url e bearer_token de "tdisk-server accesso">
set -euo pipefail
QUI=$(cd "$(dirname "$0")" && pwd); V=1.76.1; D=/etc/tdisk-backup
command -v restic >/dev/null || { apt-get -qq update; DEBIAN_FRONTEND=noninteractive apt-get -qq install -y restic python3 curl ca-certificates >/dev/null; }
if ! /usr/local/bin/rclone version 2>/dev/null | grep -q "v$V"; then
  T=$(mktemp -d); cd "$T"; F=rclone-v$V-linux-amd64.zip
  curl -fsSLO "https://downloads.rclone.org/v$V/$F"; curl -fsSL "https://downloads.rclone.org/v$V/SHA256SUMS" | grep " $F\$" | sha256sum -c --quiet
  python3 -m zipfile -e "$F" x; install -m 755 "x/rclone-v$V-linux-amd64/rclone" /usr/local/bin/rclone; cd /; rm -rf "$T"
fi
install -d -m 700 $D; umask 077
[ -s $D/password ] || head -c 24 /dev/urandom | base64 | tr '+/' '-_' > $D/password
[ -f $D/config ] || cp "$QUI/config.esempio" $D/config
if [ -n "${1:-}" ]; then { printf '[tdisk]\ntype = webdav\nvendor = rclone\n'; cat "$1"; } > $D/rclone.conf; fi
install -m 755 "$QUI/tdisk-backup" "$QUI/tdisk-agente" /usr/local/bin/
install -m 644 "$QUI/tdisk-backup.service" "$QUI/tdisk-agente.service" /etc/systemd/system/
# versões anteriores usavam um timer
if [ -f /etc/systemd/system/tdisk-backup.timer ]; then systemctl disable -q --now tdisk-backup.timer; rm /etc/systemd/system/tdisk-backup.timer; fi
systemctl daemon-reload
if grep -q '^# pagina = ' $D/rclone.conf 2>/dev/null; then systemctl enable -q tdisk-agente; systemctl restart tdisk-agente; fi
echo "$(restic version | cut -d' ' -f1,2), $(/usr/local/bin/rclone version | head -1)"
