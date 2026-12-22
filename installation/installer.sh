#!/usr/bin/env bash
# Installe le bot sur une machine Ubuntu (Oracle Cloud Always Free) :
#   bash installer.sh   depuis le dossier du bot, avec le fichier .env à côté de package.json
set -euo pipefail
DOSSIER="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DOSSIER"
[ -f .env ] || { echo "Il manque le fichier .env"; exit 1; }
chmod 600 .env

# 1 Go de mémoire : un fichier d'échange évite les coupures pendant l'installation
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  grep -q /swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
npm ci --omit=dev

sudo tee /etc/systemd/system/jarvis.service >/dev/null <<UNIT
[Unit]
Description=Bot Discord J.A.R.V.I.S.
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$DOSSIER
Environment=HEBERGE=1 TZ=Europe/Paris
ExecStart=$(command -v node) --disable-warning=ExperimentalWarning src/bot/index.js
Restart=always
RestartSec=15
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now jarvis
sleep 15
sudo journalctl -u jarvis -n 25 --no-pager
