#!/bin/sh
# Instala/atualiza o T-Disk Server no Debian 13, a partir de /opt/tdisk (package.json, src/, server/, renderer/style.css, assets/icon.png).
set -e
export DEBIAN_FRONTEND=noninteractive
command -v npm >/dev/null || { apt-get -qq update; apt-get -qq install -y --no-install-recommends nodejs npm ca-certificates curl >/dev/null; }
id tdisk >/dev/null 2>&1 || useradd --system --home-dir /var/lib/tdisk --shell /usr/sbin/nologin tdisk
install -d -m 700 -o tdisk -g tdisk /var/lib/tdisk
install -d -m 755 /etc/tdisk
[ -f /etc/tdisk/tdisk.env ] || install -m 640 -g tdisk /opt/tdisk/server/tdisk.env.esempio /etc/tdisk/tdisk.env
cd /opt/tdisk && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent
chown -R root:tdisk /opt/tdisk && chmod -R u=rwX,g=rX,o= /opt/tdisk
install -m 755 server/tdisk-server.sh /usr/bin/tdisk-server
install -m 644 server/tdisk.service /etc/systemd/system/tdisk.service
systemctl daemon-reload
if systemctl is-enabled -q tdisk 2>/dev/null; then systemctl restart tdisk; else systemctl enable -q --now tdisk; fi
echo "node $(node -v) - T-Disk Server installato. Pagina: esegui \"tdisk-server pagina\""
