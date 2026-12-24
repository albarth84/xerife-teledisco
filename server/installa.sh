#!/bin/sh
# Instala/atualiza o T-Disk Server no Debian 13, a partir de /opt/tdisk (package.json, src/, server/, assets/icon.png).
set -e
export DEBIAN_FRONTEND=noninteractive
command -v npm >/dev/null || { apt-get -qq update; apt-get -qq install -y --no-install-recommends nodejs npm ca-certificates curl >/dev/null; }
id tdisk >/dev/null 2>&1 || useradd --system --home-dir /var/lib/tdisk --shell /usr/sbin/nologin tdisk
install -d -m 700 -o tdisk -g tdisk /var/lib/tdisk
install -d -m 755 /etc/tdisk
[ -f /etc/tdisk/tdisk.env ] || install -m 640 -g tdisk /opt/tdisk/server/tdisk.env.esempio /etc/tdisk/tdisk.env
# restic e rclone (para navegar nos backups pela página), com SHA-256 conferido
mkdir -p /opt/tdisk/bin; A=$(dpkg --print-architecture)
baixar() { # url-base arquivo destino
  T=$(mktemp -d); curl -fsSL -o "$T/$2" "$1/$2"; curl -fsSL "$1/SHA256SUMS" | grep " $2\$" > "$T/s"; (cd "$T" && sha256sum -c --quiet s)
  case "$2" in *.bz2) python3 -c 'import bz2,sys; open(sys.argv[2],"wb").write(bz2.open(sys.argv[1]).read())' "$T/$2" "$3" ;; *) python3 -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); open(sys.argv[2],"wb").write(z.read([n for n in z.namelist() if n.endswith("/rclone")][0]))' "$T/$2" "$3" ;; esac
  chmod 755 "$3"; rm -rf "$T"
}
command -v heif-convert >/dev/null || apt-get -qq install -y --no-install-recommends libheif-examples libheif-plugin-libde265 >/dev/null # prévia das fotos HEIC
command -v python3 >/dev/null || apt-get -qq install -y --no-install-recommends python3 >/dev/null
/opt/tdisk/bin/restic version 2>/dev/null | grep -q '0\.20\.0' || baixar https://github.com/restic/restic/releases/download/v0.20.0 "restic_0.20.0_linux_$A.bz2" /opt/tdisk/bin/restic
/opt/tdisk/bin/rclone version 2>/dev/null | grep -q '1\.76\.1' || baixar https://downloads.rclone.org/v1.76.1 "rclone-v1.76.1-linux-$A.zip" /opt/tdisk/bin/rclone
cd /opt/tdisk; [ "${TDISK_NPM:-}" = fatto ] || npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent # aggiorna.js lo ha già fatto
chown -R root:tdisk /opt/tdisk && chmod -R u=rwX,g=rX,o= /opt/tdisk
install -m 755 server/tdisk-server.sh /usr/bin/tdisk-server
install -m 644 server/tdisk.service /etc/systemd/system/tdisk.service
install -d -m 755 /usr/lib/tdisk && install -m 755 server/aggiorna.js /usr/lib/tdisk/aggiorna.js # aggiornamenti dalla pagina web
install -m 644 server/tdisk-aggiorna.service server/tdisk-aggiorna.path /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q --now tdisk-aggiorna.path
if systemctl is-enabled -q tdisk 2>/dev/null; then systemctl restart tdisk; else systemctl enable -q --now tdisk; fi
echo "node $(node -v) - T-Disk Server installato. Pagina: esegui \"tdisk-server pagina\""
