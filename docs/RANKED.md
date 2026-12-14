# Ranked-Bot – Notizen für Entwickler

Admin-Anleitung und Befehlsliste: `ranked-bot/README.md`. MMR-Erklärung für Spieler: `docs/ranked-mmr-info.md`.
Hier steht, was man zum Weiterentwickeln wissen muss.

## Technik in Kürze

* Node.js ≥ 22.13 (`node:sqlite`), discord.js 14, Datenbank `data/ranked.db` über `src/store.js`.
* `src/events.js` = Ablauf eines Events, ohne Discord testbar. Alles läuft über `serial()` (eine Warteschlange);
  langsame Discord-Aufräumarbeiten (Ergebnis posten, Kanal sperren, Rollen) über `bg()` im Hintergrund – sonst hing
  `/submit`, weil Discord-Rate-Limits die Warteschlange blockierten.
* `src/index.js`: jeder Discord-Aufruf mit Zeitlimit (`limit(ms, …)`), Rechte eines Kanals mit **einem**
  `permissionOverwrites.set()`. Tick alle 5 s (Queue-Erinnerung, Zeitlimits, Kanäle löschen).
* Ergebnisse kommen vom Host-Server über den Lobby-Worker (`/bot`-WebSocket mit `BOT_SECRET`, Ereignisse mit
  Bestätigung, unbestätigte werden nachgeliefert).
* Tests: `npm test` (21 Tests). Neue Regel = neuer Test.

## Regeln (Stand Dezember 2026)

* 4 Spieler, 8 Rennen, FFA oder 2v2 (Abstimmung, Gleichstand = Zufall; 2v2-Teams nach MMR ausgeglichen).
* Punkte 15/11/7/2. `/dcpoints`: Letzter bekommt +2 (`dcBonus`) bei einem Verbindungsabbruch.
* MMR: paarweise Elo, Start 1000, k 32, in den ersten 5 Events k 64, Abstand der Punkte zählt bis 50 % mehr.
* No-Show: `/noshow` → 50 MMR Strafe (`noShowPenalty`), Lobby geht zu dritt weiter; aus 2v2 wird FFA.
* Queue: Erinnerung nach 30 min, nach 35 min automatisch raus.
* `/reseteverything` (nur Administrator, mit Bestätigung, legt vorher eine Sicherung an).
* `/togglemessageclear`: in `queue-join` und `verify` nur Befehle erlaubt, andere Nachrichten werden gelöscht.
* Rollen: `Placement` bis zum ersten gewerteten Event, dann Bronze … Diamond (Bot-Rolle muss darüber stehen).

## Streckenpakete und Glitch-Regeln

4 Pakete pro Event, jedes ein kompletter Plan für 8 Rennen: keine Strecke direkt hintereinander, jede Variante
höchstens einmal (`maxTrackRepeat` 1, automatisch erhöht, wenn es mehr Rennen als Varianten gibt), halb Glitch /
halb No-Glitch (`glitchShare` 0.5). Pakete werden **nach** der Format-Abstimmung erzeugt (wichtig für `noGlitchFFA`).

Markierungen im `trackPool` von `config.example.json` (18 Varianten):

| Markierung | Bedeutung | Strecken |
|---|---|---|
| `noGlitch` | nie Glitch, immer „🚫 No-Glitch“ | Tailfin Pass 2, Radiator Springs Speedway, Radiator Springs 3, Mine Shaft |
| `noGlitchFFA` | im FFA immer No-Glitch, im 2v2 zufällig | Santa Carburera 3 |
| `tornado` | Tornado-Speed-Glitch im No-Glitch erlaubt, Anzeige „🚫 No-Glitch 🌪️“ (Glitch-Rennen unverändert „⚡ Glitch“) | Tailfin Pass 1, Tailfin Pass 3, Ornament Valley 3, Radiator Springs 3 |

Verlauf: Ornament Valley 1 war kurz `noGlitchFFA`, wurde wieder freigegeben, nachdem ein FFA-Glitch gefunden wurde.
Glitchfreie Strecken zeigen bewusst trotzdem „🚫 No-Glitch“ (der Inhaber wollte keine Strecken ohne Kennzeichnung).
Wird aus 2v2 per `/noshow` FFA, setzt der Bot `noGlitchFFA`-Strecken in Paketen/Plan auf No-Glitch.

## Weitere Befehle, die später dazukamen

`/track <Strecke Variante>` (alle 18 Varianten einzeln, Bestzeiten je Variante), `/rr [race]` (Ergebnis eines
Rennens der Lobby mit Zeiten, ohne Angabe das letzte), `/queue`, `/unlink`, `/syncroles`, `/editraceamount`.

## Betrieb auf dem Pi

* Einrichtung: `ranked-bot/setup-pi.sh` (lädt Node von nodejs.org, nicht über apt – apt/curl segfaulteten einmal
  wegen eines kaputten Caches; geholfen hat `echo 3 > /proc/sys/vm/drop_caches`).
* Update: `bash ~/ranked-bot/update.sh` (siehe `docs/WORKFLOW.md`). `fix-config.js` ergänzt neue Schlüssel und
  übernimmt Strecken-Markierungen aus `config.example.json`.
* Sicherung: `backup.js` per Cron um 04:00 nach `~/rorm-backup`.
* MMR zurücksetzen: `reset-mmr.js --yes` (oder in Discord `/reseteverything`).

## Ideen für später

* **Saisons** (zu 1.0.0): Endtabelle archivieren, MMR (teilweise) zurücksetzen.
* Rangliste auf der Website: der Bot schreibt schon `data/public/leaderboard.json`; fehlt nur das Hochladen.
