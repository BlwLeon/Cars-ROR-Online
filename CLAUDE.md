# CLAUDE.md – Race-O-Rama Online

Online-Mehrspieler-Mod für *Cars Race-O-Rama* (Nintendo DS, EU, Spielcode `B6OP`): DS-Patch + Python-Server +
Windows-Launcher (melonDS) + Cloudflare-Lobby + Ranked-Discord-Bot. Repo: `BlwLeon/Cars-ROR-Online` (öffentlich),
Website: https://blwleon.github.io/Cars-ROR-Online/

Aktueller Stand: **Launcher 1.0.0-beta8, Mod R16** (Dezember 2026). Plan: noch ein paar Betas (≈ beta10), dann 1.0.0.

## Lies zuerst

| Datei | Wofür |
|---|---|
| `docs/STATUS.md` | Wo das Projekt steht, Verlauf der Betas, offene Punkte, getroffene Entscheidungen |
| `docs/WORKFLOW.md` | Wie mit dem Projektinhaber gearbeitet wird: Testen, Freigabe, Release, Pi, Website, Mac |
| `docs/DEVELOPMENT.md` | Aufbau, Entwickeln & Testen, Online-Lobby, Vorausberechnung, Release-Ablauf, Updater |
| `docs/RANKED.md` | Ranked-Bot für Entwickler: Regeln, Streckenregeln, Config, Betrieb auf dem Pi |
| `docs/RE_NOTES.md` | Spiel-Interna (Adressen, WM, Fahrzeugblock, Speicherbudget R16) – vor Patch-Änderungen lesen |
| `ranked-bot/README.md` | Admin-Anleitung des Bots (Befehle, Einrichtung) |
| `lobby-worker/README.md` | Schnittstelle und Deploy des Lobby-Workers |

## Feste Regeln (nicht verhandelbar)

1. **Nichts auf GitHub pushen ohne ausdrückliche Freigabe** des Inhabers – weder `main` noch `release` noch
   `mac-test`. Erst lokal bauen/testen lassen, dann fragen. „push auf main“/„mach den Release“ = Freigabe.
   Nach jedem Push prüfen, dass er wirklich angekommen ist (`git ls-remote origin main`) – einmal ging ein Commit
   auf einen falschen lokalen Branch und der Pi holte den alten Stand.
2. **Niemals Spieldateien** ins Repo oder in Releases (ROMs, `.sav`, Savestates `.ml?`, BIOS, Grafiken von
   Disney/Pixar/THQ/Nintendo). `.gitignore` deckt das ab – trotzdem vor jedem Commit prüfen.
3. **macOS nicht ins Release**, bevor es auf einem echten Mac getestet ist (nur Testbuilds über Branch `mac-test`).
4. Ein Push auf `release` erzeugt ein **öffentliches Release**, und der Updater bietet es allen Spielern an.
   Nur auf ausdrücklichen Wunsch.

## Sprache und Stil

* Mit dem Inhaber **Deutsch** sprechen, knapp und konkret. Er testet selbst unter Windows und meldet Ergebnisse.
* Code-Kommentare, Commit-Messages, Doku: Deutsch. **Ausnahmen:** Discord-Bot-Texte und Befehle komplett
  **Englisch**; Release-Notes Englisch mit deutschem Teil nach `---`; Launcher-Oberfläche EN + DE
  (`launcher/ui/i18n.js`, `launcher/core/i18n.py` – immer beide Sprachen pflegen).
* Commits: kurze deutsche Zusammenfassung, Bereich vorn (`ranked-bot: …`, `Launcher: …`, `Updater: …`).

## Befehle

```bash
cd ranked-bot && npm test                 # Bot-Tests (node:test, 21 Tests) – nach jeder Bot-Änderung
./patch/build.sh                          # DS-Patch -> patch/net.elf (clang + ld.lld; net.elf ist eingecheckt)
launcher\run_dev.bat                      # Launcher aus dem Quellcode (Windows)
launcher\build_launcher.bat               # Windows-Paket -> launcher\release\ (Python 3.11+ über den py-Launcher)
python server/server.py --lag 150 --jitter 30 --loss 5 --spike 2   # schlechte Verbindung simulieren
```

* **Launcher-UI ohne Python ansehen:** `launcher/ui/index.html#mock` (`#mock-de`, `-host`, `-intro`, `-setup`,
  `-ranked`, `-upd` = Update-Fenster). Für Screenshots Playwright, Viewport 1100×700.
* **Updater testen ohne neues Release:** `"RORM Online.exe" --pretend-version 1.0.0-beta7` → bietet das aktuelle
  Release als Update an und installiert es über sich selbst.

## Fallen, die schon Zeit gekostet haben

* **Speicherbudget des DS-Patches:** Patch-Code + Puffer liegen im Main-Heap neben Strecken/Autos. R15 (142 KB) ließ
  Autovia 1 zu viert abstürzen, R16 braucht 83 KB. Neue Puffer nur nach Messung (`docs/RE_NOTES.md`, „R16“).
* **4 Spieler lokal testen:** 4 getrennte Launcher-Ordner (eigene MAC je `user/launcher.json`). NICHT melonDS
  „Launch new instance“ – melonDS 1.1.0 stürzt mit mehreren Instanzen + Netzwerk in einem Prozess selbst ab
  (0xc0000005 in melonDS.exe). Das ist kein Fehler der Mod.
* **Windows-Firewall** merkt sich Freigaben pro Programmpfad: neuer Ordner = neue Abfrage. Häufigste Ursache für
  „Keine direkte Verbindung zum Host“. (Der Updater behält den Ordner, daher kein Problem mehr nach Updates.)
* **MOD_VER** bei jeder Änderung an Patch oder Server-Protokoll in `server/server.py` **und**
  `launcher/core/nat.py` erhöhen (Lobby zeigt nur Räume gleicher Version).
* **Versionsnummern:** nur `1.0.0-betaN`, `-rcN`, `1.0.0`, `1.0.1` … Der Updater (`parse_ver`) kennt keine
  Unterversionen wie `beta8.1` – die würden nie angeboten. Hotfix = nächste Beta bzw. nächste Patch-Version.
* **Oberflächen-Port:** pywebview nutzt bei festem Profil sonst immer Port 42001; zwei Launcher zeigten dann die
  Oberfläche des anderen. Jetzt `_ui_port()` in `launcher/main.py` (aus dem Ordnerpfad). Nicht zurückbauen.
* **Updater auf Windows:** Austausch per `install.cmd` (cmd + robocopy, Pfade als Umgebungsvariablen). Kein
  verstecktes PowerShell (wurde blockiert). Das Skript startet erst, wenn es sich im Log gemeldet hat.
* **Pi-Bot-Config:** `update.sh` → `fix-config.js` übernimmt Strecken-Markierungen (`noGlitch`, `noGlitchFFA`,
  `tornado`) aus `config.example.json` in die `config.json` auf dem Pi. Regeländerungen also in
  `config.example.json` machen.

## Wo was läuft

* **GitHub Actions:** `build.yml` (main: Patch + Windows-Paket), `release.yml` (Branch `release` → Tag + Release
  `v<VERSION>` mit `docs/release-notes/v<VERSION>.md`), `pages.yml` (Ordner `website/` → GitHub Pages),
  `mac.yml` (Branch `mac-test` → Entwurfs-Release mit DMG/Zip).
* **Lobby-Worker:** `https://rorm-lobby.jumboschreinerisduenn.workers.dev` (Cloudflare, Free-Plan, Konto geteilt
  mit dem Projekt 3CS). Nur neu deployen, wenn `lobby-worker/src` geändert wurde.
* **Ranked-Bot:** läuft auf dem Raspberry Pi des Inhabers (Dienst `rorm-bot`). Update: Inhaber führt
  `bash ~/ranked-bot/update.sh` aus (holt `main` von GitHub). Discord: https://discord.gg/J65zgFV8b9 (dauerhaft).
