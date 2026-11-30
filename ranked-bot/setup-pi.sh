#!/usr/bin/env bash
# RORM Ranked-Bot auf einem Raspberry Pi (Raspberry Pi OS / Debian) einrichten.
# Aufruf aus dem Bot-Ordner oder von überall:  bash ~/ranked-bot/setup-pi.sh
# Kann beliebig oft ausgeführt werden (z. B. nach einem Update der Dateien).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ME="$(id -un)"
SERVICE=rorm-bot
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mFEHLER: %s\033[0m\n' "$*"; exit 1; }

command -v apt-get >/dev/null || die "Kein apt gefunden – läuft hier Home Assistant OS? Dann bitte Bescheid geben (Docker-Variante)."
[ -f "$DIR/package.json" ] || die "package.json fehlt – liegt das Skript im Ordner ranked-bot?"
[ -f "$DIR/.env" ] || die ".env fehlt in $DIR (DISCORD_TOKEN, BOT_SECRET)."
[ -f "$DIR/config.json" ] || die "config.json fehlt in $DIR."

ARCH="$(uname -m)"
say "System: $(. /etc/os-release && echo "$PRETTY_NAME") · $ARCH · RAM $(free -m | awk '/Mem:/{print $2}') MB"

# ---- Node.js >= 22.13 ----
node_ok() {
  command -v node >/dev/null || return 1
  node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'
}
if node_ok; then
  say "Node $(node -v) ist schon installiert"
else
  say "Node.js 22 installieren (offizielles Paket von nodejs.org, ohne apt)"
  case "$ARCH" in
    aarch64) NARCH=arm64 ;;
    armv7l)  NARCH=armv7l ;;
    x86_64)  NARCH=x64 ;;
    *) die "Unbekannte Architektur $ARCH." ;;
  esac
  for t in curl tar xz; do
    command -v $t >/dev/null || { sudo apt-get install -y -qq curl xz-utils || die "$t fehlt und apt klappt nicht."; break; }
  done
  curl -fsS -o /dev/null https://nodejs.org/dist/ || die "curl erreicht nodejs.org nicht (Fehler oben). Gleiches Problem wie bei apt?"
  VER="$( (curl -fsSL https://nodejs.org/dist/latest-v22.x/ || true) | grep -o "node-v22\.[0-9.]*-linux-$NARCH\.tar\.xz" | head -1 || true)"
  [ -n "$VER" ] || die "Node-22-Paket für $NARCH nicht gefunden."
  echo "Lade $VER …"
  curl -fL --progress-bar "https://nodejs.org/dist/latest-v22.x/$VER" -o /tmp/node.tar.xz
  sudo tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --exclude='*/README.md' --exclude='*/LICENSE' --exclude='*/CHANGELOG.md'
  rm -f /tmp/node.tar.xz
  hash -r
  node_ok || die "Node-Installation hat nicht geklappt ($(node -v 2>/dev/null || echo 'kein node'))."
  say "Node $(node -v) installiert"
fi
NODE="$(command -v node)"

# ---- Abhängigkeiten ----
say "Abhängigkeiten installieren (npm ci)"
cd "$DIR"
rm -rf node_modules            # evtl. von Windows mitkopiert
npm ci --omit=dev --no-audit --no-fund

# ---- Dienst ----
say "Dienst $SERVICE einrichten"
sudo tee /etc/systemd/system/$SERVICE.service >/dev/null <<EOF
[Unit]
Description=RORM Ranked Bot
After=network-online.target
Wants=network-online.target

[Service]
User=$ME
WorkingDirectory=$DIR
ExecStart=$NODE --env-file=.env --no-warnings=ExperimentalWarning src/index.js
Restart=always
RestartSec=15

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable $SERVICE >/dev/null
sudo systemctl restart $SERVICE

# ---- tägliches Backup der Datenbank (7 Tage, rollierend) ----
say "Backup einrichten (täglich 04:00 nach ~/rorm-backup)"
LINE="0 4 * * * cd $DIR && $NODE --no-warnings backup.js >/dev/null 2>&1 # rorm-bot-backup"
( crontab -l 2>/dev/null | grep -v '# rorm-bot-backup' ; echo "$LINE" ) | crontab -
"$NODE" --no-warnings backup.js || echo "(Backup-Test fehlgeschlagen – siehe oben)"

sleep 8
say "Status"
systemctl --no-pager --lines=15 status $SERVICE || true
echo
echo "Fertig. Log live ansehen:  journalctl -u $SERVICE -f"
echo "Neustart nach Updates:     sudo systemctl restart $SERVICE"
