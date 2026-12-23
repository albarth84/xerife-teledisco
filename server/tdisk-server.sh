#!/bin/sh
# /usr/bin/tdisk-server: roda o comando com o usuário e as variáveis do serviço
set -a; . /etc/tdisk/tdisk.env; set +a
exec setpriv --reuid=tdisk --regid=tdisk --init-groups env HOME=/var/lib/tdisk /usr/bin/node /opt/tdisk/server/tdisk-server.js "$@"
