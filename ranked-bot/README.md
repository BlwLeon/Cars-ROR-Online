# RORM Ranked-Bot

> Der Bot selbst spricht Englisch (alle Discord-Nachrichten und Befehle); diese Anleitung für Admins ist auf Deutsch.

Discord-Bot für den Ranked-Modus von Race-O-Rama Online – nach dem Vorbild der Mario-Kart-Wii-Lounge.
Zusammengeführt aus den beiden Community-Entwürfen (Queue-Bot `rorm-bot` und Table-Bot `rorm-tablebot`).

## So läuft ein Ranked-Event

1. **Einmalig verknüpfen:** `/link` im Discord → der Bot zeigt einen 6-stelligen Code (nur für dich sichtbar).
   Im Launcher unter *Profil → Discord (Ranked)* eintragen → **Verknüpfen**. Damit gehört die Online-Kennung
   des Launchers (MAC) zu deinem Discord-Konto. Mehrere PCs pro Person sind möglich.
2. **Queue:** in `#queue-join` mit `/c` beitreten, `/ch` = beitreten *und* „ich kann mit meinem Netzwerk hosten“,
   `/d` = verlassen. Nur verknüpfte Spieler dürfen in die Queue.
   Nach 30 Minuten erinnert der Bot (Knopf **Stay** oder erneut `/c`), nach 35 Minuten ohne Reaktion nimmt er dich raus.
   Kommt jemand aus der Lobby nicht: `/noshow` – er bekommt eine MMR-Strafe und ihr fahrt zu dritt weiter.
3. **Lobby:** Sind 4 Spieler da, legt der Bot den Kanal `lobby-1` an (Nummer steigt, wenn schon Lobbys laufen).
   Lesen dürfen alle, schreiben nur die 4 Spieler und Admins.
4. **Abstimmung FFA / 2v2** per Knopf. Wenn alle abgestimmt haben oder die Zeit um ist, steht das Format fest.
   Gleichstand (auch 2:2) entscheidet der Zufall. Bei 2v2 bildet der Bot die Teams ausgeglichen nach MMR
   (Stärkster + Schwächster gegen die beiden mittleren).
5. **Strecken-Pakete:** Nach dem Format erzeugt der Bot 4 zufällige Pakete – je ein kompletter Streckenplan für alle
   Rennen, mit Kategorie pro Rennen (⚡ Glitch / 🚫 No-Glitch). Die Spieler stimmen ab (eigene Abstimmung, weil die
   Taktik bei FFA und 2v2 verschieden ist), Gleichstand = Zufall. Pakete sind ausgewogen: keine Strecke zweimal direkt
   hintereinander, jede Strecke(nvariante) höchstens zweimal, Glitch/No-Glitch halb/halb. Der Plan steht danach im
   Kanal, vor jedem Rennen kommt „Nächstes Rennen: …“. **Fährt der Host eine andere Strecke, wird das Rennen nicht
   gewertet** (Strecke und Variante meldet der Server mit). Glitch/No-Glitch kann der Bot nicht prüfen – das ist
   Spielregel, Verstöße korrigieren Admins mit `/edittable`.
6. **Host:** zufällig unter den `/ch`-Spielern (gibt es keinen, kann sich jemand in der Lobby mit `/ch` melden).
   Der Host startet im Launcher den Server mit *Auch online anbieten* und dem **Ranked-Code** aus dem Kanal.
   Sobald der Server online ist, postet der Bot den **Raumcode** – alle treten damit bei.
7. **Rennen:** nach jedem Rennen schickt der Server des Hosts das Ergebnis (über den Lobby-Worker) an den Bot.
   Der Bot postet Platzierungen + Punkte und die Gesamttabelle. Gewertet werden nur verknüpfte Spieler der Lobby.
8. **Nach 8 Rennen:** 5 Minuten Korrekturfrist (`/edittable`), dann Wertung: Endplatzierung, MMR, Ergebnis in
   `#ranked-results`, Rangliste in `#leaderboard` wird aktualisiert. Der Lobby-Kanal wird nach 60 Minuten gelöscht.

Fällt der Server des Hosts aus, meldet der Bot das – mit demselben Ranked-Code neu starten, die Tabelle bleibt.

## Befehle

| Befehl | Wo | Wer |
|---|---|---|
| `/link` | überall | alle – Code für den Launcher |
| `/unlink [player]` | überall | alle – eigene Launcher-Verknüpfungen löschen (MMR bleibt); Admins auch für andere |
| `/queue` | überall (im Queue-Kanal öffentlich, sonst nur für dich) – wer wartet und wie lange | alle |
| `/c` · `/ch` · `/d` | `#queue-join` (`/ch` auch in der Lobby: als Host melden) | verknüpfte Spieler |
| `/rr [race]` | Lobby: Ergebnis mit Zeiten und schnellster Runde (ohne Angabe: letztes Rennen) | alle |
| `/table` | Lobby | alle |
| `/edittable race player place` | Lobby | Spieler der Lobby, Admins |
| `/noshow player` | Lobby, vor dem ersten Rennen: Spieler ist nicht gekommen → raus aus der Lobby, −`noShowPenalty` (50) MMR, Lobby läuft mit den übrigen weiter (2v2 wird FFA, unter 2 Spielern Abbruch) | Admins jederzeit, Spieler der Lobby nach `noShowMinutes` (10) |
| `/dcpoints player race` | Lobby: Spieler, der durch Verbindungsabbruch Letzter war (oder gar nicht im Rennen), bekommt die Punkte des letzten Platzes + `dcBonus` (2) | Spieler der Lobby, Admins |
| `/mmr [player]` · `/leaderboard` · `/h2h a b` · `/track track` (jede Variante einzeln) | überall | alle |
| `/stop` | Queue: leeren · Lobby: Event abbrechen (ohne Wertung) | Admins |
| `/forcestart` | Queue: Lobby sofort mit den Spielern in der Queue starten (mind. 2; unter 4 immer FFA) | Admins |
| `/submit` | Lobby: sofort werten, ohne Korrekturfrist (mit den bisherigen Rennen) | Admins |
| `/closechannel` | beendete Lobby: Kanal sofort löschen statt nach 60 Minuten | Admins |
| `/penalty player amount [reason]` | MMR-Strafe (z. B. Verlassen, unsportlich), öffentlich im Ergebnis-Kanal, steht bei `/mmr` | Admins |
| `/togglemessageclear` | im aktuellen Kanal normale Nachrichten löschen (nur Befehle) – an/aus; Startwert `channels.commandOnly` (queue-join, verify). Admins dürfen weiter schreiben. Bot braucht dort „Nachrichten verwalten“ | Admins |
| `/syncroles` | allen Ranked-Spielern die Rolle ihres aktuellen Rangs geben (z. B. nach dem Anlegen der Rollen) | Admins |
| `/reseteverything [links]` | ALLE Ranked-Daten löschen (MMR, Statistik, Events; mit `links:true` auch die Verknüpfungen) – mit Bestätigungsknopf, vorher automatisches Backup in `data/` | nur Administrator |
| `/forceclose [lobby]` | Lobby sofort beenden, **ohne** MMR; Kanal wird nach 1 Minute gelöscht (auch von außerhalb mit Nummer) | Admins |
| `/editraceamount amount` | in einer Lobby: Rennanzahl nur dieser Lobby · sonst: Standard für neue Lobbys | Admins |

**`/edittable`:** `place` 1–4, oder 0 = gar nicht im Rennen. Hatte der Fahrer einen Platz, tauscht er mit dem, der den
neuen Platz hatte; war er nicht im Rennen (z. B. Verbindungsabbruch), wird er eingereiht und die anderen rutschen nach hinten.
Wurde ein Rennen gar nicht erfasst (Server-Absturz), als `race` die nächste Nummer angeben – der Bot legt es an,
dann die Plätze der Reihe nach setzen. Jede Änderung wird im Kanal protokolliert.

## Streckenpool

`config.json → ranked.trackPool`: alle Strecken/Varianten, aus denen gelost wird (`variant` = Variante − 1 wie im
Server-Log, `null` = Strecke hat nur eine Variante). Weitere Einstellungen: `trackPackages` (Anzahl Pakete, 0/1 =
ohne Abstimmung), `glitchShare` (Anteil Glitch-Rennen), `maxTrackRepeat` (1 = keine Strecke doppelt in einem Paket; nur bei
mehr Rennen als Varianten im Pool wird automatisch wiederholt), `enforceTracks` (falsche Strecke nicht werten).
Varianten ohne Glitch-Abkürzung tragen im Pool `"noGlitch": true` (Mine Shaft, Tailfin Pass 2, Radiator Springs 3,
Speedway): Sie werden nie als Glitch-Rennen gelost, sondern immer als No-Glitch. `"noGlitchFFA": true` (Ornament Valley 1,
Santa Carburera 3): Glitch nur im 2v2 möglich, im FFA immer No-Glitch. `"tornado": true` (Tailfin Pass 1 und 3,
Ornament Valley 3, Radiator Springs 3): Der Tornado-Speed-Glitch ist dort auch im No-Glitch erlaubt, Anzeige `🚫 No-Glitch 🌪️`;
als Glitch-Rennen unverändert `⚡ Glitch`.
Ohne `trackPool` wählt der Host frei wie bisher.

## Punkte und MMR

**Punkte pro Rennen:** 15 / 11 / 7 / 2 (Platz 1–4, `config.json → ranked.points`). Gewählt, damit im 2v2 ein Team mit
Platz 1+4 (17) knapp hinter einem Team mit 2+3 (18) liegt; die Abstände 4/4/5 halten FFA ausgewogen. Ausgezählte (DNF) bekommen die Punkte
des Platzes, auf dem das Spiel sie gewertet hat; wer gar nicht im Rennen war (Verbindung verloren), bekommt 0.
Platzierungen werden unter den Lobby-Spielern neu durchgezählt (Fremde im Raum zählen nicht). Verbindungsabbruch: `/dcpoints`.

**Endplatzierung:** nach Gesamtpunkten (2v2: Teampunkte), gleiche Punkte = gleicher Platz.

**MMR** – paarweises Elo wie in der Mario-Kart-Lounge (`src/mmr.js`):

```
Erwartung   E_ij = 1 / (1 + 10^((R_j − R_i) / 400))
Ergebnis    S_ij = 1 (mehr Punkte als j) · 0,5 (gleich) · 0 (weniger)
Abstand     M_ij = 1 + 0,5 · min(1, |Punkte_i − Punkte_j| / größtmöglicher Abstand)
Änderung    ΔR_i = K_i / (N − 1) · Σ_j M_ij · (S_ij − E_ij)
```

* Jeder spielt gegen jeden: Platz 1 von 4 „gewinnt“ dreimal, Platz 2 zweimal usw.
* Gegen Stärkere gewinnt man mehr und verliert weniger; die Summe aller Änderungen ist ~0 (kein Inflationseffekt).
* Ein deutlicher Sieg zählt bis zu 50 % mehr als ein knapper.
* `K = 64` in den ersten 5 Events (schnelles Einpendeln), danach `K = 32`. Start-MMR 1000.
* 2v2: Team-Rating = Mittel der beiden Spieler, jedes Mitglied bekommt die Teamänderung.
* Ränge (Bronze < 900 ≤ Silver < 1100 ≤ Gold < 1300 ≤ Platinum < 1500 ≤ Diamond; Start 1000 = Silver) – alles in `config.json`.

Beispiel: 4 neue Spieler mit 1000, FFA mit 100 / 72 / 50 / 28 Punkten → +40 / +13 / −13 / −40.
Nach den ersten 5 Events halb so viel (+20 / +6 / −7 / −20). Wer größere Ausschläge will, erhöht `k`/`kNew`.

## Einrichten

**Voraussetzungen:** Node.js ab 22.13, eine Discord-Application mit Bot (eine der beiden vorhandenen
Applications kann weiterverwendet werden).

1. **Bot einladen:** Developer Portal → *OAuth2 → URL Generator*: Scopes `bot` + `applications.commands`;
   Rechte: *Kanäle verwalten, Rollen verwalten, Nachrichten senden, Links einbetten, Nachrichtenverlauf lesen,
   Reaktionen hinzufügen*. (Rollen verwalten braucht er, um in Lobby-Kanälen Schreibrechte zu setzen.)
2. **Kanäle anlegen:** `#queue-join`, `#ranked-results`, `#leaderboard` (Namen in `config.json` änderbar).
   Die Kategorie „Ranked Lobbies“ legt der Bot selbst an.
3. **Geheimnis für den Lobby-Worker** (einmalig, auf dem PC mit wrangler):
   ```
   cd lobby-worker
   npx wrangler secret put BOT_SECRET      # langes zufälliges Passwort eingeben
   npx wrangler deploy                     # Worker mit den Ranked-Endpunkten hochladen
   ```
4. **Bot konfigurieren:**
   ```
   cd ranked-bot
   npm install
   copy config.example.json config.json     # clientId, guildId, Kanal-/Rollennamen eintragen
   copy .env.example .env                   # DISCORD_TOKEN und dasselbe BOT_SECRET eintragen
   npm start
   ```
   `config.json` und `.env` stehen in `.gitignore` – **Tokens nie committen oder teilen.**
5. Die Admin-Befehle (`/stop`, `/forcestart`, `/forceclose`, `/editraceamount`, `/submit`, `/closechannel`) sind standardmäßig nur für Mitglieder mit „Nachrichten verwalten“ sichtbar; unter
   *Servereinstellungen → Integrationen → Bot* lassen sie sich für eure Admin-Rollen freigeben. Zusätzlich prüft der
   Bot selbst: Administrator-Recht oder eine Rolle aus `adminRoles`.

6. **Rang-Rollen** (optional, `config.json → roles`): Rollen `Placement`, `Bronze`, `Silver`, `Gold`, `Platinum`, `Diamond`
   anlegen (Namen = `ranks[].role` bzw. `roles.placement`). Die **Rolle des Bots muss in der Rollenliste über diesen
   Rollen stehen**, sonst darf er sie nicht vergeben. Der Bot setzt die Rolle nach jedem Event, bei `/link` und mit
   `/syncroles`; bis `roles.placementEvents` (1) gewertete Events gilt `Placement`.
   Neue Mitglieder bekommen `Placement` automatisch, wenn im Developer Portal unter *Bot → Privileged Gateway Intents*
   der **Server Members Intent** an ist (sonst startet der Bot ohne diese Funktion und meldet das im Log).

**Tests ohne Discord:** `npm test` (Punkte, Tabellen, MMR, kompletter Event-Ablauf).

## Hosting

Der Bot braucht einen dauerhaft laufenden Rechner mit Node.js und **dauerhaftem Speicher** für `data/ranked.db`
(Verknüpfungen, MMR, Events). Er öffnet keine Ports – er verbindet sich nur nach außen (Discord + Lobby-Worker).

* **Eigener PC/Server (einfachste Variante):** z. B. der headless Windows-Server. Autostart über die
  Aufgabenplanung („Beim Start“, Programm `npm`, Argumente `start`, Starten in `…\ranked-bot`) oder mit `pm2`.
  `data/` regelmäßig sichern.
* **Kostenlose Hoster:** gehen, wenn sie dauerhaften Speicher (Volume) anbieten. Hoster, die bei jedem Neustart
  die Festplatte zurücksetzen, verlieren sonst die MMR. Ein späterer Umzug der Daten in Cloudflare D1 ist
  vorbereitet (alle Zugriffe laufen über `src/store.js`).

Ist der Bot kurz offline, gehen keine Rennen verloren: der Lobby-Worker hebt die Ergebnisse auf und liefert sie
nach, sobald der Bot wieder verbunden ist. Verknüpfen (`/link`) geht nur, während der Bot läuft.

## Für die spätere Webseite

Nach jeder Wertung schreibt der Bot `data/public/leaderboard.json` (Rangliste mit MMR, Rang, Events, Siegen +
die letzten 50 Events mit Ergebnis). Eine Webseite (z. B. auf Cloudflare Pages oder direkt vom Worker
ausgeliefert) kann diese Datei anzeigen – sie muss dafür nur irgendwohin hochgeladen werden.

## Technik

```
Launcher (Profil)  ── POST /link {code, mac} ──►  Lobby-Worker  ──WebSocket──►  Bot  (prüft Code, speichert MAC ↔ Discord)
Host-Server        ── WebSocket {ranked, race} ─►  Lobby-Worker  ──WebSocket──►  Bot  (Tabelle, MMR)
```

| Datei | Inhalt |
|---|---|
| `src/index.js` | Discord-Anbindung: Kanäle, Rechte, Knöpfe, Rangliste |
| `src/commands.js` | Slash-Befehle |
| `src/events.js` | Ablauf eines Events (ohne Discord testbar) |
| `src/scoring.js` · `src/mmr.js` | Punkte/Tabelle · MMR-Formel |
| `src/lobbyLink.js` | Verbindung zum Lobby-Worker (Ereignisse mit Bestätigung) |
| `src/store.js` | SQLite-Datenbank `data/ranked.db` |
| `src/render.js` | Texte und Embeds |

**Vertrauen:** Die Ergebnisse kommen vom Server des Hosts. Ein Host mit verändertem Server könnte sie fälschen –
dafür gibt es `/edittable`, das Änderungsprotokoll im Kanal und Admins. Der Ranked-Code ist nur im Lobby-Kanal
sichtbar.

## Updates auf dem Raspberry Pi

`bash ~/ranked-bot/update.sh` holt den neuesten Stand von GitHub (`main`), behält `config.json`, `.env` und die
Datenbank, ergänzt neue Einstellungen (`fix-config.js`), installiert bei Bedarf Abhängigkeiten und startet den Dienst neu.
