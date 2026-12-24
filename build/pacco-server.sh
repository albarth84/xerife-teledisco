#!/bin/sh
# Pacchetto di T-Disk Server per la release (solo file del repository: la chiave dell'app non c'è mai): sh build/pacco-server.sh [cartella]
set -e
cd "$(dirname "$0")/.."; F="${1:-.}/T-Disk-Server.tar.gz"
# su Windows git convertirebbe i fine riga e gli script non partirebbero su Linux
git -c core.autocrlf=false -c core.eol=lf archive --format=tar.gz -o "$F" HEAD package.json package-lock.json src server assets/icon.png
if tar -tzf "$F" | grep -q chave-api.dat; then echo "chiave dell'app nel pacchetto"; rm "$F"; exit 1; fi
if tar -xzOf "$F" server/installa.sh | grep -q "$(printf '\r')"; then echo "fine riga di Windows nel pacchetto"; rm "$F"; exit 1; fi
ls -l "$F"
