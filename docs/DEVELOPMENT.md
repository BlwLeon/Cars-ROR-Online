# Entwickler-Notizen

Stand: Beta 8 (Launcher `1.0.0-beta8`, Mod `R16`), Dezember 2026. Für die Weiterarbeit an einem anderen PC.
Einstieg für Claude Code: `CLAUDE.md`; Projektstand `docs/STATUS.md`, Abläufe `docs/WORKFLOW.md`, Bot `docs/RANKED.md`.

## Grundregeln des Projekts

* **Niemals Spieldateien** ins Repo oder in Releases (ROMs, Spielstände, Savestates, BIOS, Grafiken/Logos von
  Disney/Pixar/THQ/Nintendo). `.gitignore` deckt `*.nds`, `*.sav`, `*.ml?` usw. ab – trotzdem vor jedem Commit prüfen.
* Auf GitHub wird erst gepusht, wenn eine Version **live getestet und freigegeben** ist. Zwischenstände gehen als
  Zip/Testordner an die Tester.
* macOS kommt erst ins Release, wenn es auf einem echten Mac getestet ist (bisher nur Testbuilds über `mac-test`).

## Aufbau

| Ordner | Inhalt |
|---|---|
| `patch/` | DS-Patch. `src/net.c` (UDP/IP-Stack, Konfig `CRNETCFG`), `src/vwm.c` (virtuelle WM-Bibliothek: Räume, Port-Nachrichten, Data-Sharing-Lockstep, Netz-Uhr, **Vorausberechnung**), `src/qol.c` (Komfort-Patches). `build.sh` → `net.elf` (eingecheckt). |
| `server/server.py` | Server (eine Datei, nur Standardbibliothek): Räume, zuverlässige Nachrichten, Lockstep-Weiterleitung, Rennverlauf/DNF, Online-Lobby-Client (STUN, WebSocket, Hole Punching), Messfahrt-Aufzeichnung. |
| `launcher/` | Launcher (Python + pywebview, Oberfläche in `ui/`). `core/rom.py` patcht die ROM und schreibt `CRNETCFG`, `core/melon.py` melonDS-Konfig, `core/servers.py` Suche/Hosten/Konsole, `core/nat.py` Lobby-Client + Weiterleiter (`ClientRelay`, 127.0.0.1:27016), `core/pad.py` Controller (SDL). |
| `lobby-worker/` | Cloudflare Worker für Online-Räume – siehe `lobby-worker/README.md`. |
| `tools/` | `read_vwm.py` (Zustand aus Savestate), `ds_messfahrt.py` + `vorfuehrfahrt.py` (automatische Testfahrten, Windows). |
| `docs/` | `STATUS.md` (Projektstand), `WORKFLOW.md` (Abläufe), `RANKED.md` (Bot-Interna), `RE_NOTES.md` (Spiel-Interna, Adressen, Fahrzeugblock), `TESTS.md`, `ranked-mmr-info.md` (MMR-Erklärung für Discord), `release-notes/`. |
| `ranked-bot/` | Ranked-Discord-Bot (Node.js), siehe `docs/RANKED.md`. |
| `website/` | GitHub-Pages-Seite (Download, Anleitung, FAQ). |

### `CRNETCFG` (vom Launcher in die gepatchte ROM geschrieben)

Offset 16: Server-IP (4) + Port (2) · 56: Auto-Navigation (0 aus, 1 Menü, 2 Host, 3 Beitreten) · 57: Profilplatz ·
58: `1` = Vorausberechnung aus · 59: frei.

## Entwickeln & testen

* **Launcher aus dem Quellcode:** `launcher\run_dev.bat` (lädt melonDS, installiert pywebview/pysdl2, startet
  `main.py`). Nutzt `patch/net.elf` und `server/server.py` direkt aus dem Repo; patcht die ROM neu, sobald sich
  `net.elf` ändert (Hash in `user/launcher.json`).
* **Patch bauen:** `./patch/build.sh` (clang + ld.lld). Danach den Launcher neu starten.
* **UI im Browser ansehen:** `launcher/ui/index.html#mock-de` (Varianten: `#mock-de-host`, `-off`, `-setup`, `-intro`, `-ranked`, `-upd`)
  – läuft ohne Python mit Testdaten.
* **Mehrere Spieler auf einem PC:** je Spieler ein eigener Launcher-Ordner (eigenes `user/`), z. B. die Testordner
  `F:\Modding\CarsRORM\Test_Beta2\Spieler_A..D` (Entwicklungsmodus, `rom_source` zeigt auf die eigene ROM).
* **Schlechte Verbindung simulieren:** `python server/server.py --lag 150 --jitter 30 --loss 5 --spike 2`.
  Den Server dann *nicht* zusätzlich im Launcher starten (sonst Port doppelt belegt).
* **Zustand nachsehen:** Savestate (Shift+F1) → `python tools/read_vwm.py <datei.ml1>` (D, Wartezeiten, Uhr,
  Vorausberechnung `pred_n/pred_k/pred_skip`).
* **Testfahrten (Windows):** `tools\Messfahrt_starten.bat` fährt ein festes Programm und lässt den Server die
  Fahrzeugblöcke nach `server_dslog.txt` schreiben (Marken je Abschnitt). `tools\Vorfuehrfahrt_starten.bat` fährt
  in Schleife (Gerade, Slalom, Vollbremsung, Sprung, Kurven) zum Zuschauen auf dem anderen PC. Beide brauchen
  melonDS als aktives Fenster (pausieren/abbrechen sonst).
* Test-Checkliste für Robustheit: `docs/TESTS.md`.

## Online-Lobby (ohne VPN)

* Host: `server.py --lobby URL [--private]` → STUN über den Server-Socket (gleiche Router-Zuordnung wie fürs
  Spiel) → WebSocket zur Lobby → Raumcode in `lobby_status.json` (zeigt der Launcher). Beitritt: Lobby meldet
  Adresse des Mitspielers, Server schickt ~5 s lang `RORM-PUNCH`.
* Mitspieler: `ClientRelay.join()` → eigene STUN-Adresse → `POST /join` → stanzt Host-Adresse (und Heimnetz-IP des
  Hosts für gleiches Netz) → leitet `127.0.0.1:27016` ⇄ Host weiter. melonDS bekommt per `rom.set_server` die
  Adresse 127.0.0.1:27016. Abfragen des Launchers (`CRRO-…`) werden getrennt von den Spielpaketen zurückgeleitet.
* Grenzen: Hosten über Mobilfunk (CGNAT) geht nicht, Beitreten schon. Kein Relay-Rückfall (Worker können kein UDP).
* Mac-App: TLS braucht das mitgelieferte `certifi` (gepacktes Python kennt die System-Zertifikate nicht).

## Ranked (Discord-Bot, Community-Projekt)

Ordner `ranked-bot/` (Node.js), Anleitung in `ranked-bot/README.md`. Ablauf: `/link` (Code im Launcher unter
*Profil → Discord*) → Queue `/c` `/ch` `/d` → Lobby-Kanal, Abstimmung FFA/2v2 → Host startet den Server mit
**Ranked-Code** (`server.py --ranked CODE`, im Launcher Feld unter *Selbst hosten*) → der Server schickt nach jedem
Rennen (16 s Nachfrist für späte Zielmeldungen) das Ergebnis über die Lobby-Verbindung → Worker → Bot → Tabelle,
nach 8 Rennen MMR. Punkte 15/11/7/2, Start-MMR 1000. Regeln und Streckenmarkierungen: `docs/RANKED.md`. Test ohne Discord: `cd ranked-bot && npm test`.
Läuft auf einem Raspberry Pi (`ranked-bot/setup-pi.sh`, Dienst `rorm-bot`); Updates: `bash ~/ranked-bot/update.sh`
(holt `main` von GitHub, behält Config und Datenbank). Im Launcher hinter *Einstellungen → Allgemein →
Ranglisten-Funktionen anzeigen*.
Worker braucht dafür das Secret `BOT_SECRET` (siehe `lobby-worker/README.md`).

## Vorausberechnung der Gegner (Beta 6)

Format des 20-Byte-Fahrzeugblocks und die Funktionen im Spiel: `docs/RE_NOTES.md`, Abschnitt M3.
In `vwm.c` `pred_apply()`: Position = neuester echter Block + Tempo (Mittel aus 2 Frames) × fehlende Frames
(max 12). Stoßerkennung (Tempoänderung > 15/Frame) → 8 Frames keine Vorausberechnung, Vorsprung halbiert sich je
Frame. Sonst wird die gezeigte Position mit dem Tempo fortgeschrieben und höchstens 10 Einheiten/Frame korrigiert
(kein Springen bei unregelmäßigen Paketen). Zähler/Prüfsumme/Runde/Streckenmeter bleiben aus dem Lockstep-Block.
Offline-Auswertung mit der Messfahrt: Abstand zur echten Position Ø 116 → 17 Einheiten bei 6 Frames Verzögerung.

## Release-Ablauf

1. Version erhöhen: `VERSION` in `launcher/main.py`. Bei Änderungen an Patch oder Server-Protokoll auch `MOD_VER`
   in **`server/server.py` und `launcher/core/nat.py`** (beide gleich; die Lobby zeigt nur Räume gleicher Version).
2. `docs/release-notes/v<VERSION>.md` schreiben (Englisch, kurze deutsche Zusammenfassung am Ende), README(s) prüfen.
3. `main` pushen (CI baut Patch + Windows-Paket), dann `git push origin main:release` → Workflow `release.yml`
   baut das Windows-Paket und legt Tag + Release `v<VERSION>` mit den Release-Notes an.
4. **Mac-Testbuild:** auf Branch `mac-test` pushen → Workflow `mac.yml` baut DMG/Zip in einen Entwurf-Release
   `mac-test` (inkl. Selbsttest: App startet als Server und meldet sich bei der Lobby an). Am Mac nach dem Kopieren
   einmal `xattr -cr "/Applications/RORM Online.app"`.
5. Lobby-Worker nur neu deployen, wenn `lobby-worker/src` geändert wurde.

## Updater (ab Beta 8)

`launcher/core/updater.py`: prüft beim Start `releases/latest` (nur reguläre Releases, Version aus dem Tag), lädt die
`-windows.zip` nach `user/update/` (Größe + SHA-256 aus der API), startet `install.cmd` (robocopy, Pfade per
Umgebungsvariablen) und beendet sich. Das Skript wartet auf den Launcher, kopiert alles außer `user/` (die
`_internal`-Ordner gespiegelt) und startet `RORM Online.exe --updated`. Test ohne neues Release:
`"RORM Online.exe" --pretend-version 1.0.0-beta6` bietet das aktuelle Release als Update an. Patch Notes = Text aus
`docs/release-notes/v<Version>.md`; der Launcher zeigt den Teil vor `---` (Englisch) bzw. danach (Deutsch).
Jede Installation hat einen eigenen Port für die Oberfläche (`_ui_port`, aus dem Ordnerpfad).

## Offene Punkte (Stand Beta 8)

* Playtest der Vorausberechnung mit mehreren Leuten an verschiedenen Anschlüssen (Schalter an/aus vergleichen).
* macOS-Version in ein Release aufnehmen, sobald am Mac getestet (Lobby, Konsole, Controller).
* OpenGL-Schwarzbild in melonDS (auch offline) – Hinweis im Launcher, Ursache bei melonDS.
* Speicherbudget des Patches im Blick behalten (R16: 83 KB, siehe RE_NOTES „R16“). Neue Puffer nur nach Messung.
  Lokale 4-Spieler-Tests mit getrennten Launcher-Ordnern, NICHT mit melonDS-„Launch new instance“ (stürzt selbst ab).
* Feedback zum Ruckeln der Gegner sammeln; Ranked-Saisons (Archiv der Endtabelle) für 1.0.0.
* Evtl. die Durchdringung bei Wandtreffern verkleinern (Teil-Vorausberechnung) – erst nach dem Playtest entscheiden.
