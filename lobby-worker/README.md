# Online-Lobby (Cloudflare Worker)

Vermittelt Online-Räume ohne VPN: Raumcodes, öffentliche Raumliste und das Treffen für UDP Hole Punching.
Die Renndaten laufen **nie** über die Lobby, sondern direkt zwischen den PCs (Host-Server ⇄ Launcher der Mitspieler).

* Läuft unter `https://rorm-lobby.jumboschreinerisduenn.workers.dev` (Cloudflare-Konto, auf dem auch `3cs-lobby` liegt).
  Diese Adresse steht als Standard in `launcher/core/nat.py` (`LOBBY_DEFAULT`); überschreibbar per `lobby_url` in
  `user/launcher.json`.
* Ein Worker + ein Durable Object (`Lobby`, SQLite-Klasse – im Free-Plan erlaubt). Es wird nichts gespeichert;
  Raumdaten hängen an der WebSocket-Verbindung des Hosts.

## Schnittstelle

| Weg | Wer | Inhalt |
|---|---|---|
| `GET /host` (WebSocket) | Host-Server (`server.py --lobby URL`) | sendet `{"t":"host",name,ip,port,lan,lport,ver,players,max,public}`, bekommt `{"t":"room",code}`; später `{"t":"players",n}`. Die Lobby schickt bei Beitritten `{"t":"join",ip,port,name}`. |
| `GET /rooms?ver=R15` | Launcher (nur auf Knopfdruck) | öffentliche Räume gleicher Mod-Version |
| `POST /join` `{code,ip,port,ver,name}` | Launcher beim Beitreten | Antwort `{ip,port,lan,lport,name}`; 404 = Raum weg, 409 = andere Version |

| `GET /bot?key=BOT_SECRET` (WebSocket) | Ranked-Bot (`ranked-bot/`) | bekommt Ereignisse `{t:"room"\|"race"\|"room_closed", id, rc, …}` und bestätigt sie mit `{t:"ack", id}`; unbestätigte bleiben im Speicher des Durable Objects (max. 500) und werden beim nächsten Verbinden nachgeliefert. Außerdem `{t:"link", req, code, mac, name}` → Antwort `{t:"link_result", req, ok, user}` |
| `POST /link` `{code, mac, name}` | Launcher (*Profil → Discord*) | wartet bis 8 s auf die Antwort des Bots; 503 = Bot offline |

Ranked-Server (`server.py --lobby URL --ranked CODE`) schicken über ihre Host-Verbindung zusätzlich
`{"t":"ranked", rc}` (Antwort `{"t":"ranked_ok"}`) und nach jedem Rennen `{"t":"race", race}` (bis 16 KB).

Alle anderen Pfade: 404 ohne Durable-Object-Aufruf.

## Verbrauch (Free-Plan, 100.000 Anfragen/Tag – geteilt mit 3CS)

* Host: 1 Anfrage beim Anmelden + je 1 WebSocket-Nachricht bei Änderung der Spielerzahl (20 Nachrichten = 1 Anfrage).
  Lebenszeichen alle 30 s als WebSocket-Protokoll-Ping → kostenlos.
* Mitspieler: 1 Anfrage je „Aktualisieren“, 1 je Beitritt. Es gibt kein automatisches Abfragen.
* Ranked: 1 Nachricht je Rennen (Host) + 1 je Bestätigung (Bot) + je Ereignis ein paar Speicher-Schreibvorgänge; der Bot hält eine WebSocket-Verbindung (Lebenszeichen kostenlos). Ein Event mit 8 Rennen kostet weit unter 100 Anfragen.

## Ranked-Geheimnis

Der Bot meldet sich mit einem Passwort an, das nur er und der Worker kennen:
`npx wrangler secret put BOT_SECRET` (einmalig; dasselbe Passwort kommt in `ranked-bot/.env`).
Lokal testen: `lobby-worker/.dev.vars` mit `BOT_SECRET=…` anlegen (steht in `.gitignore`), dann `npx wrangler dev`.

## Deploy (nur nötig, wenn `src/index.js` geändert wurde)

Auf einem PC mit Node.js (Windows: in PowerShell `npx.cmd` statt `npx`, falls Skripte gesperrt sind):

```
cd lobby-worker
npx wrangler login      # einmalig, Browser-Anmeldung beim Cloudflare-Konto
npx wrangler deploy
```

Die Mod-Version (`MOD_VER` in `server/server.py` und `launcher/core/nat.py`) wird von der Lobby nur verglichen –
für eine neue Version muss der Worker **nicht** neu deployt werden.
