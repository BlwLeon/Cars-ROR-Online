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

Alle anderen Pfade: 404 ohne Durable-Object-Aufruf.

## Verbrauch (Free-Plan, 100.000 Anfragen/Tag – geteilt mit 3CS)

* Host: 1 Anfrage beim Anmelden + je 1 WebSocket-Nachricht bei Änderung der Spielerzahl (20 Nachrichten = 1 Anfrage).
  Lebenszeichen alle 30 s als WebSocket-Protokoll-Ping → kostenlos.
* Mitspieler: 1 Anfrage je „Aktualisieren“, 1 je Beitritt. Es gibt kein automatisches Abfragen.

## Deploy (nur nötig, wenn `src/index.js` geändert wurde)

Auf einem PC mit Node.js (Windows: in PowerShell `npx.cmd` statt `npx`, falls Skripte gesperrt sind):

```
cd lobby-worker
npx wrangler login      # einmalig, Browser-Anmeldung beim Cloudflare-Konto
npx wrangler deploy
```

Die Mod-Version (`MOD_VER` in `server/server.py` und `launcher/core/nat.py`) wird von der Lobby nur verglichen –
für eine neue Version muss der Worker **nicht** neu deployt werden.
