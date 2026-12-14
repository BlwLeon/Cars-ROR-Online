# Zusammenarbeit und Abläufe

Wie Änderungen vom Code zu den Spielern kommen und was der Projektinhaber dabei selbst macht.

## Grundprinzip

Claude baut und prüft, was ohne Windows/DS geht (Tests, Syntax, UI-Vorschau, Logik). Der Inhaber baut unter
Windows, testet mit echten Mitspielern und gibt frei. **Gepusht wird erst nach seiner Freigabe.** Bei Fehlern
schickt er Logs (siehe unten) – erst die Logs lesen, dann die Ursache benennen, dann ändern.

## Rechner und Ordner des Inhabers

* **Laptop:** Arbeitskopie `C:\Code\rorm\Cars-ROR-Online` (Git, aktuell).
* **Desktop-PC:** `F:\Modding\CarsRORM` mit der eigenen ROM und den Testordnern, u. a. `Test_Beta2\Spieler_A..D`
  (vier getrennte Launcher für lokale 4-Spieler-Tests) und `Claude outputs\` (Testbuilds, z. B.
  `Cars-ROR-Online-updater`).
* **Raspberry Pi 3:** Ranked-Bot (`~/ranked-bot`, Dienst `rorm-bot`), Zugriff des Inhabers per SSH/Tailscale.
* Hat Windows und einen Mac zum Testen (Mac-Test steht noch aus).

## Launcher-/Patch-Änderung testen

1. Änderung machen, lokal prüfen (Python-Syntax, `#mock`-UI im Browser, ggf. Playwright-Screenshot).
2. Inhaber baut mit `launcher\build_launcher.bat` (Ergebnis in `launcher\release\RORM-Online\`). Den `user`-Ordner
   aus einem bestehenden Test-Build hineinkopieren, dann ist keine ROM-Einrichtung nötig.
3. Für Mehrspieler-Tests: Zip an die Freunde oder getrennte Ordner lokal.
4. Erst nach „läuft“/„hat funktioniert“ committen und – nach Freigabe – pushen.

**Logs, nach denen man fragt** (alle im Launcher-Ordner unter `user/`, Ausnahme Server):
`crash_log.txt` (Startschritte, Abstürze des Launchers), `launcher_log.txt` (API-Fehler),
`update/update_log.txt` (Updater), `server/server_log.txt` + `server_portlog.txt` (Server, je 5 Sitzungen
aufgehoben), Windows-Ereignisanzeige bei Abstürzen von melonDS.exe. Im Spiel: blauer Absturz-Bildschirm → Foto.

## Release

1. `VERSION` in `launcher/main.py` erhöhen (`1.0.0-beta9` …; bei Patch-/Protokolländerung auch `MOD_VER` in
   `server/server.py` + `launcher/core/nat.py`).
2. `docs/release-notes/v<VERSION>.md`: Englisch, dann `---`, dann Deutsch. Der Updater zeigt im Launcher den
   passenden Teil – also kurz und für Spieler verständlich halten.
3. README.md/README.de.md (Statuszeile „Neu in …“) und ggf. `website/index.html` (FAQ-Texte stehen EN im HTML und
   DE im Skript-Objekt `DE`) anpassen; `docs/STATUS.md` aktualisieren.
4. Mit Freigabe: `git push origin main` und `git push origin main:release`. `release.yml` baut ~3–5 Minuten.
   Danach prüfen: `https://api.github.com/repos/BlwLeon/Cars-ROR-Online/releases/latest` zeigt die neue Version
   mit `…-windows.zip` und `digest`.
5. Spieler bekommen das Update beim nächsten Launcher-Start angeboten; die Website zeigt es automatisch.

## Ranked-Bot ändern

1. Änderung in `ranked-bot/`, Regeln/Strecken in `config.example.json`, Test dazu in `ranked-bot/test/`,
   `npm test` muss grün sein.
2. Mit Freigabe auf `main` pushen und prüfen, dass es angekommen ist (z. B. Archiv
   `https://github.com/BlwLeon/Cars-ROR-Online/archive/refs/heads/main.tar.gz` enthält die Änderung).
3. Inhaber führt auf dem Pi `bash ~/ranked-bot/update.sh` aus (lädt `main`, behält `config.json`, `.env`,
   `data/`, ergänzt neue Einstellungen, startet den Dienst neu). Laufende Lobbys behalten ihren Plan.
4. Discord zeigt neue/geänderte Slash-Befehle manchmal erst nach Strg+R.

## Website

`website/index.html` (eine Seite, Bilder in `website/img/*.webp`, Schrift Anton lokal). Push auf `main` mit
Änderungen unter `website/` → `pages.yml` veröffentlicht. Screenshots stammen aus der Launcher-Vorschau
(`#mock…`), Namen darin sind ausgedacht. Browser-Cache: Strg+F5.

## Mac-Testbuild

Push auf `mac-test` (Freigabe!) → `mac.yml` baut DMG/Zip für Apple Silicon in den Entwurfs-Release `mac-test`
(nur für den Inhaber sichtbar) und testet selbst, ob der Server startet und sich bei der Lobby meldet.
Am Mac: Rechtsklick → Öffnen, ggf. `xattr -cr "/Applications/RORM Online.app"`.

## Was Claude in Sitzungen nicht selbst kann

* Windows-Programme ausführen (Launcher, melonDS, cmd/robocopy) – das testet der Inhaber.
* Auf den Pi zugreifen – Befehle für ihn formulieren.
* Discord-Einstellungen, GitHub-Pages-Einstellungen, Cloudflare-Secrets – Schritte für ihn beschreiben.
