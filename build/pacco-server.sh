#!/bin/sh
# Pacchetto di T-Disk Server per la release (solo file del repository: la chiave dell'app non c'è mai): sh build/pacco-server.sh [cartella]
set -e
cd "$(dirname "$0")/.."; F="${1:-.}/T-Disk-Server.tar.gz"
git archive --format=tar.gz -o "$F" HEAD package.json package-lock.json src server assets/icon.png
if tar -tzf "$F" | grep -q chave-api.dat; then echo "chiave dell'app nel pacchetto"; rm "$F"; exit 1; fi
ls -l "$F"
