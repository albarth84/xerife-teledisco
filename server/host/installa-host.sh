#!/bin/bash
# No host do Proxmox: liga a unidade do T-Disk Server (contêiner $1) como storage de backup "T-Disk".
# Desfazer: pvesm remove T-Disk; systemctl disable --now tdisk-mount; rm /etc/systemd/system/tdisk-mount.service; pct set $1 --delete mp1
set -euo pipefail
CT="${1:?uso: installa-host.sh <id do contêiner>}"; QUI=$(cd "$(dirname "$0")" && pwd); V=1.76.1
if ! /usr/local/bin/rclone version 2>/dev/null | grep -q "v$V"; then
  T=$(mktemp -d); cd "$T"; F=rclone-v$V-linux-amd64.zip
  curl -fsSLO "https://downloads.rclone.org/v$V/$F"; curl -fsSL "https://downloads.rclone.org/v$V/SHA256SUMS" | grep " $F\$" | sha256sum -c --quiet
  python3 -m zipfile -e "$F" x; install -m 755 "x/rclone-v$V-linux-amd64/rclone" /usr/local/bin/rclone; cd /; rm -rf "$T"
fi
TOKEN=$(pct exec "$CT" -- tdisk-server token | sed -n 's/^Token: //p'); [ -n "$TOKEN" ]
install -d -m 700 /etc/tdisk
(umask 077; printf '[tdisk]\ntype = webdav\nurl = http://tdisk/\nvendor = rclone\nunix_socket = /var/lib/tdisk-host/webdav.sock\nbearer_token = %s\n' "$TOKEN" > /etc/tdisk/rclone.conf)
mkdir -p /mnt/tdisk
install -m 644 "$QUI/tdisk-mount.service" /etc/systemd/system/tdisk-mount.service
systemctl daemon-reload; systemctl enable -q tdisk-mount; systemctl restart tdisk-mount
mountpoint -q /mnt/tdisk
pvesm status 2>/dev/null | grep -q '^T-Disk ' || pvesm add dir T-Disk --path /mnt/tdisk --content backup --is_mountpoint 1 --prune-backups keep-last=4
pvesm status --storage T-Disk
