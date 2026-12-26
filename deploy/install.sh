#!/usr/bin/env bash
# One-time server setup. Expects the repository at /opt/peel.
set -euo pipefail

if [ ! -f /etc/peel.env ]; then
  (umask 077 && echo "PEEL_SESSION_SECRET=$(openssl rand -hex 32)" > /etc/peel.env)
fi
install -m 644 /opt/peel/deploy/peel-update.service /opt/peel/deploy/peel-update.timer /etc/systemd/system/
systemctl daemon-reload
/usr/bin/bash /opt/peel/deploy/update.sh --force
systemctl enable --now peel-update.timer
