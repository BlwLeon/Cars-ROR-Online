#!/usr/bin/env bash
# Bot auf den neuesten Stand von GitHub (Branch main) bringen – ohne scp.
# Behält config.json, .env und data/ (Datenbank); ergänzt neue Einstellungen per fix-config.js und startet neu.
# Aufruf:  bash ~/ranked-bot/update.sh
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="https://github.com/BlwLeon/Cars-ROR-Online/archive/refs/heads/main.tar.gz"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "== Lade $URL"
curl -fsSL "$URL" | tar xz -C "$TMP"
SRC="$(find "$TMP" -maxdepth 2 -type d -name ranked-bot | head -1)"
[ -n "$SRC" ] || { echo "ranked-bot im Archiv nicht gefunden"; exit 1; }

OLD_LOCK="$(sha1sum "$DIR/package-lock.json" 2>/dev/null | cut -c1-40 || true)"
echo "== Dateien aktualisieren (config.json, .env und data/ bleiben)"
rm -rf "$DIR/src.new" && cp -r "$SRC/src" "$DIR/src.new" && rm -rf "$DIR/src" && mv "$DIR/src.new" "$DIR/src"
for f in package.json package-lock.json config.example.json fix-config.js reset-mmr.js backup.js update.sh setup-pi.sh README.md; do
  [ -f "$SRC/$f" ] && cp "$SRC/$f" "$DIR/$f"
done

cd "$DIR"
if [ "$OLD_LOCK" != "$(sha1sum package-lock.json | cut -c1-40)" ]; then
  echo "== Abhängigkeiten haben sich geändert -> npm ci"
  npm ci --omit=dev --no-audit --no-fund
fi
echo "== Einstellungen ergänzen"
node fix-config.js
echo "== Neustart"
sudo systemctl restart rorm-bot
sleep 6
systemctl --no-pager --lines=8 status rorm-bot || true
