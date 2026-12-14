#!/bin/sh
# Install or update the relay on a Debian host (run as root from the unpacked server/ folder).
# Node comes from Debian's own package (20.x on Debian 13), which is enough for `ws`.
set -eu
cd "$(dirname "$0")"

command -v node >/dev/null && command -v npm >/dev/null && command -v curl >/dev/null || { apt-get update && apt-get install -y nodejs npm curl; }

install -d /opt/rtw-relay
install -m 644 relay.mjs package.json package-lock.json /opt/rtw-relay/
(cd /opt/rtw-relay && npm ci --omit=dev --no-audit --no-fund)

# settings: keep an existing file, otherwise start from the defaults
[ -f /etc/rtw-relay.env ] || install -m 644 rtw-relay.env.example /etc/rtw-relay.env

install -m 644 rtw-relay.service /etc/systemd/system/rtw-relay.service
systemctl daemon-reload
systemctl enable rtw-relay
systemctl restart rtw-relay
sleep 1
systemctl is-active rtw-relay
curl -fsS http://127.0.0.1:8787/healthz && echo
