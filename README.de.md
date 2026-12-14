<p align="center">
  <img src="launcher/ui/logo.svg" width="120" alt="Race-O-Rama Online Logo">
</p>

<h1 align="center">Race-O-Rama Online</h1>

<p align="center">
  Online-Mehrspieler für <b>Cars Race-O-Rama</b> (Nintendo DS, Europa) – Rennen mit bis zu 4 Spielern über das Internet.<br>
  Eigener Netcode · Launcher mit einem Klick · melonDS inklusive
</p>

<p align="center">
  <a href="README.md">🇬🇧 English version</a>
</p>

> **Status: Beta 9** ([Änderungen](../../releases)). Alles hier Beschriebene funktioniert und wurde mit 4 Spielern aus verschiedenen Netzwerken
> getestet – mit kleinen Ecken und Kanten ist aber zu rechnen. Fehlermeldungen sind sehr willkommen
> (siehe [Mithelfen](#mithelfen)).
>
> **Neu in Beta 9:** **Time Trial** – ein Knopf neben *Raum beitreten*, der das Spiel offline direkt im Hauptmenü startet,
> um Strecken ohne Server zu üben. Beta 8 brachte den [selbst aktualisierenden Launcher](#aktualisieren), Beta 7 brachte den [Ranked-Modus](#ranked-community-discord)
> mit dem Community-Discord, und seit Beta 6 geht online **ohne VPN** – Raum hosten und einen 4-stelligen Raumcode weitergeben.

---

## Was ist das?

Cars Race-O-Rama für den Nintendo DS hat nur **lokalen Drahtlos-Mehrspieler**: Die Konsolen funken direkt
miteinander über das eigene Funkprotokoll des DS. Emulatoren können das zwischen Instanzen auf einem PC
nachbilden, über das Internet bricht es aber zusammen – das Spiel erwartet wenige Millisekunden Verzögerung und
trennt die Verbindung oder läuft mit 3 FPS.

Race-O-Rama Online ersetzt die Funkschicht des Spiels durch **eigenen Netcode**, der über einen kleinen Server
läuft – ähnlich wie Wiimmfi oder Super Mario Odyssey Online:

* **Virtuelle Funkschicht** – die Aufrufe des Spiels an Nintendos WLAN-Bibliothek (Raum öffnen, suchen, beitreten,
  Daten senden) werden auf unseren eigenen Code umgeleitet. Das Spiel glaubt weiterhin, mit DS-Konsolen in der
  Nähe zu sprechen.
* **Kleiner Netzwerk-Stack auf DS-Seite** – der Patch bringt einen eigenen kleinen UDP/IP-Stack mit und spricht
  über das WLAN des Emulators mit dem Server.
* **Server** – verwaltet Räume (ein Host + bis zu 3 Mitspieler), leitet Lobby-Nachrichten *zuverlässig* weiter
  (Bestätigungen, Wiederholungen, Umsortieren) und Renndaten mit geringer Verzögerung.
* **Lockstep fürs Internet** – im Rennen zeigt jede Konsole alle Autos mit derselben kleinen Verzögerung, die sich
  automatisch an den Ping anpasst. Verlorene Pakete werden gezielt nachgeliefert, sodass Rennen auch bei
  schlechter Verbindung weiterlaufen. Der Rennstart ist für alle framegenau: Alle Konsolen teilen sich die
  Sync-Uhr des Spiels, und ruckelt ein Emulator (Shader laden, Ladezeiten), warten die anderen auf ihn.
* **Vorausberechnung der Gegner** – jede Konsole simuliert nur ihr eigenes Auto; die anderen werden aus kleinen
  Zustandspaketen gezeichnet (Position, Ausrichtung, Eingaben, Streckenfortschritt …). Statt sie dort zu zeigen,
  wo sie vor ein paar Frames waren, rechnet der Patch jeden Gegner dorthin voraus, wo er *jetzt* ist (Dead
  Reckoning, wie in den meisten Online-Rennspielen), und korrigiert Zusammenstöße und Wandtreffer weich.
  Ergebnisse und Zielzeiten bleiben unberührt.
* **Online-Lobby ohne VPN** – ein winziger Lobby-Dienst vergibt Raumcodes und hilft zwei PCs, eine direkte
  Verbindung durch ihre Router aufzubauen (UDP Hole Punching, wie bei vielen Spielen mit Listen-Server). Die
  Renndaten selbst laufen nie über die Lobby.
* **Komfort-Patches** – das Spiel springt direkt zu *Host* oder *Beitreten*, und der online unbenutzte
  *Single Card Play*-Knopf (Download Play) ist ausgeblendet.

Der **Launcher** verbindet alles: Er patcht deine eigene Kopie des Spiels, richtet melonDS ein, findet Server und
startet das Spiel mit einem Klick.

## Funktionen

* 🏁 **Online-Rennen mit bis zu 4 Spielern** – inklusive Grand Prix, Kollisionen und Überholen
* 🖱️ **Spielen mit einem Klick** – *Raum hosten* oder *Raum beitreten*: Das Spiel überspringt Titelbild,
  Profilauswahl und Menüs und landet direkt in der Lobby
* ⏱️ **Time Trial** – der Knopf *Time Trial* startet das Spiel offline mit deiner Online-Lizenz direkt im Hauptmenü:
  Strecken üben, kein Server nötig
* 🌍 **Online-Räume ohne VPN** – mit *Auch online anbieten* hosten und den 4-stelligen Raumcode weitergeben,
  oder einen öffentlichen Raum aus der Liste wählen. Keine Konten, keine Portfreigabe
* 🔍 **Automatische Server-Suche** – Server deiner Freunde erscheinen von selbst: über Tailscale, im LAN und in
  VPNs wie Radmin VPN oder ZeroTier
* 🖥️ **Hosten mit einem Klick** – der Server läuft im Hintergrund; seine Konsole lässt sich im Launcher (oder in
  einem eigenen Fenster) öffnen und zeigt Spielernamen statt IP-Adressen
* 🏎️ **Vorausberechnung der Gegner** – andere Autos erscheinen dort, wo sie jetzt sind, nicht wo sie vor ein
  paar Frames waren (abschaltbar unter *Einstellungen → Allgemein*)
* 🏆 **Ranked-Modus** – Ranglistenrennen der Community mit MMR, Rängen und automatischer Wertung über den
  [Ranked-Discord](https://discord.gg/J65zgFV8b9) (einschalten unter *Einstellungen → Allgemein → Ranglisten-Funktionen anzeigen*)
* 🔓 **Online alles freigeschaltet** – eigenes Online-Profil (Profilplatz 3) mit allen Autos und Strecken;
  deine Story-Profile bleiben unberührt
* 📊 **Profil & Statistik** – Rennen, Siege, Ø Platz und häufigste Gegner; Klick auf ein Rennen zeigt alle Fahrer
  mit Zielzeit, bester Runde und Rundenzeiten
* 🎮 **Tastatur- und Controller-Belegung** – mit den Aktionen im Spiel (Fahren, Bremse, Fähigkeit, Springen …);
  später eingesteckte Controller werden automatisch erkannt
* 🖼️ **Bild-Einstellungen** – Anordnung der Bildschirme, OpenGL-Hochskalierung bis 8×, Vollbild
* 🌐 **Deutsch & Englisch**
* 📦 **Alles dabei** – melonDS und alle Abhängigkeiten sind enthalten; du bringst nur dein eigenes Spiel mit

## Voraussetzungen

* Windows 10 oder 11 (64 Bit)
* Deine eigene, legal erworbene Kopie von **Cars Race-O-Rama (Europa)** als `.nds`-Datei (Spielcode `B6OP`)
* Zum Spielen mit Freunden: für **Online-Räume** nichts weiter (Internetverbindung genügt). Alternativ
  [Tailscale](https://tailscale.com) oder ein anderes VPN – siehe [Netzwerk](#netzwerk)

## Installation

1. **`RORM-Online-…-windows.zip`** aus dem [neuesten Release](https://github.com/BlwLeon/Cars-ROR-Online/releases/latest)
   herunterladen ([alle Releases](https://github.com/BlwLeon/Cars-ROR-Online/releases)) und irgendwo entpacken
   (z. B. `Dokumente\RORM-Online`).
2. **`RORM Online.exe`** starten.
   * Windows zeigt eventuell *„Der Computer wurde durch Windows geschützt“*, weil das Programm neu und noch nicht
     signiert ist. *Weitere Informationen → Trotzdem ausführen* klicken. Das Programm ist Open Source und wird
     automatisch aus diesem Repository gebaut.
3. Sprache wählen, dann **deine eigene Spieldatei** (`.nds`) auswählen. Der Launcher prüft sie und erstellt eine
   Online-Kopie in seinem Ordner `user`. Deine Original-Datei wird nicht verändert.
4. Ein kurzes **Erste Schritte**-Fenster führt durch den Rest: Online-Namen wählen (*Profil*), Steuerung
   einrichten (*Einstellungen*), mit Freunden verbinden (*Server*) und losfahren (*Spielen*). Es lässt sich
   jederzeit über *Erste Schritte* unten links wieder öffnen.

### Aktualisieren

Seit Beta 8 sucht der Launcher beim Start nach einer neuen Version, zeigt die Patch Notes und installiert sie mit einem
Klick: Er lädt das Update, schließt sich, tauscht seine Programmdateien aus und startet neu. Der Ordner `user`
(Spielstand, Einstellungen, Rennverlauf, Discord-Verknüpfung) bleibt unangetastet, und weil der Ordner gleich bleibt,
behält die Windows-Firewall ihre Freigabe. Abschalten oder von Hand suchen unter *Einstellungen → Allgemein*.

Von Beta 7 oder älter: die neue Version in einen neuen Ordner entpacken und den Ordner `user` hineinkopieren.

## Spielen

**Alle in einem Raum brauchen dieselbe Launcher-Version.** Zuerst unter *Profil* einen Fahrernamen festlegen –
der Launcher fragt vor dem ersten Start danach.

### Online-Raum (ohne VPN)

**Host (ein Spieler):**
1. Reiter *Server* → *Selbst hosten* → **Auch online anbieten** angehakt lassen → **Server starten**. Fragt
   Windows nach der Firewall: Zugriff für *private und öffentliche* Netzwerke erlauben.
2. Nach kurzer Zeit zeigt der Launcher deinen **Online-Raumcode** (4 Ziffern). Gib ihn deinen Freunden.
   Mit *Nur per Code* erscheint der Raum nicht in der öffentlichen Liste.
3. Reiter *Spielen* → **Raum hosten**. Das Spiel springt direkt zum Host-Bildschirm – Raum öffnen.

**Alle anderen:**
1. Reiter *Server* → *Online-Räume* → **Aktualisieren** und den Raum wählen, oder den **Raumcode** eingeben →
   **Beitreten**.
2. Reiter *Spielen* → **Raum beitreten** und den Raum aus der Liste wählen.

Der Host sollte an einem normalen Heimanschluss hängen (WLAN/Kabel). Hosten über **mobile Daten**
(Handy-Hotspot) klappt meist nicht, weil Mobilfunknetze keine Verbindungen von außen hereinlassen – Beitreten über
mobile Daten funktioniert.

**„Keine direkte Verbindung zum Host“?** Meist blockiert die Windows-Firewall den Launcher (bzw. beim Host den
Server) – vor allem nach dem Entpacken einer neuen Version in einen neuen Ordner, weil Windows sich die Freigabe pro
Programmpfad merkt. `RORM Online.exe` und `server\RORM-Server.exe` für private **und** öffentliche Netzwerke
zulassen (*Windows-Sicherheit → Firewall → App durch die Firewall zulassen*).

### Ranked (Community-Discord)

Ranglistenrennen organisiert ein Community-Bot im **[Ranked-Discord](https://discord.gg/J65zgFV8b9)**:
1. Im Launcher: *Einstellungen → Allgemein* → **Ranglisten-Funktionen anzeigen** (beim ersten Mal erscheint ein kurzer Hinweis).
2. Im Discord `/link` eingeben und den Code unter *Profil → Discord (Ranked)* eintragen → **Verknüpfen**.
3. Mit `/c` in die Queue (`/ch`, wenn du hosten kannst). Zu viert legt der Bot einen Lobby-Kanal an: FFA/2v2 und ein
   Streckenpaket wählen. Der Host trägt unter *Selbst hosten* den **Ranked-Code** aus dem Kanal ein und startet den
   Server, alle treten dem Raum bei. Die Rennen werden automatisch gewertet, danach ändern sich MMR und Rang.

Der Bot ist Open Source ([`ranked-bot/`](ranked-bot/), mit Einrichtungsanleitung) und läuft überall mit Node.js.

### Über Tailscale / VPN / LAN

Alle sind im selben Tailnet (Tailscale) oder VPN-Netz (Radmin VPN, ZeroTier, …) oder im selben Heimnetz. Der Host
startet den Server (*Auch online anbieten* kann aus bleiben); alle anderen gehen auf *Server* → **Suchen**, wählen
den Server des Hosts (der Punkt unten links wird grün) und dann *Spielen* → **Raum beitreten**.

Dann Strecke wählen und los! Der Host spielt auf demselben PC, auf dem der Server läuft. Der Server läuft, solange
der Launcher offen ist – beim Schließen des Launchers wird er beendet (sobald auch das Spiel zu ist). Der Knopf **Konsole** neben *Du hostest*
zeigt, was der Server gerade macht.

## Netzwerk

Das Spiel selbst braucht nur **ausgehende** Verbindungen zum Server – Spieler müssen nie Ports freigeben.
Der **Server** muss aber für alle erreichbar sein. Dafür gibt es mehrere Wege:

* **Online-Räume (Standard, ohne Einrichtung)** – beim Hosten mit *Auch online anbieten* meldet sich der Server bei
  einem kleinen Lobby-Dienst an (ein Cloudflare Worker, Quellcode in [`lobby-worker/`](lobby-worker)). Er erfährt
  seine öffentliche Adresse per STUN; tritt jemand mit dem Raumcode bei, schicken sich beide Seiten gleichzeitig
  Pakete, damit ihre Router die Verbindung durchlassen (*UDP Hole Punching*). Der beitretende Launcher leitet den
  Spielverkehr dann direkt zum Host weiter. Die Lobby speichert nur Raumname, Spielerzahl und die öffentliche
  Adresse des Hosts, solange der Raum offen ist – keine Konten, keine Spieldaten. Klappt mit den meisten
  Heimroutern; nicht, wenn eine Seite hinter einem sehr strengen NAT sitzt (z. B. Hosten über mobile Daten, manche
  Firmennetze) – dann Tailscale nutzen.
* **Tailscale** – ein kostenloses VPN, das eure PCs in ein privates Netz
  bringt. Keine Router-Einstellungen; der Launcher findet Server im Tailnet automatisch. Ideal für Freundeskreise.
* **Andere VPNs / LAN (Radmin VPN, ZeroTier, Hamachi, gleiches Heimnetz)** – der Launcher sucht zusätzlich per
  Broadcast in allen lokalen Netzwerkadaptern. Taucht ein Server trotzdem nicht auf, die VPN-IP des Hosts unter
  *Server* → *Adresse eingeben* eintragen. Windows stuft Radmin-Adapter oft als *öffentliches* Netz ein – der Host
  muss den Server in der Firewall also auch für öffentliche Netze erlauben.
* **Öffentliche IP / Portfreigabe** – UDP-Port `27015` zum Server-PC weiterleiten und anderen die öffentliche
  Adresse geben (Reiter *Server* → *Adresse eingeben*). Funktioniert, braucht aber Zugriff auf den Router.

Einen dauerhaft laufenden öffentlichen Community-Server gibt es noch nicht – bei Online-Räumen ist jeder Host sein
eigener Server. Wenn du einen **festen Community-Server** hosten möchtest (jeder kleine Linux-Rechner reicht, es
ist eine einzige Python-Datei), öffne bitte ein [Issue](../../issues).

### Eigenen Server betreiben

Der Server ist eine einzelne Python-3-Datei ohne Abhängigkeiten und läuft unter Windows, Linux und macOS:

```
python server/server.py            # UDP-Port 27015
python server/server.py 27016 --name "Mein Server"
python server/server.py --lobby https://rorm-lobby.jumboschreinerisduenn.workers.dev   # auch als Online-Raum anbieten
```

| Option | Bedeutung |
|---|---|
| `--name` | Name in der Server-Suche und in der Raumliste |
| `--lobby URL` / `--private` | Server als Online-Raum anbieten (mit `--private` nur per Raumcode) |
| `--show-ips` | IP- und MAC-Adressen in der Konsole zeigen (standardmäßig ausgeblendet; die Log-Datei enthält sie immer) |
| `--lag MS --jitter MS --loss % --spike N` | schlechte Verbindung zum Testen simulieren |

Jede Sitzung schreibt `server_log.txt` (vollständiges Log zur Fehlersuche) und `server_console.txt` (was die
Konsole zeigt) neben den Server; die letzten 5 Sitzungen bleiben als `server_log.1.txt` … `server_log.5.txt`
erhalten. Der Server merkt sich außerdem beendete Rennen (Spieler, Plätze, Zeiten) bis zum Neustart; die Launcher
holen sie sich für die Profil-Statistik ab.

## Aus dem Quellcode bauen

| Teil | Ort | Wie |
|---|---|---|
| DS-Patch (`net.elf`) | `patch/` | `./patch/build.sh` (braucht `clang` + `ld.lld`) |
| Launcher + Server (Windows) | `launcher/` | `launcher\build_launcher.bat` (braucht Python 3.11+) → `launcher\release\` |
| Launcher aus dem Quellcode | `launcher/` | `launcher\run_dev.bat` |
| Launcher (macOS, Testversionen) | `launcher/` | `launcher/build_mac.sh` (GitHub Actions auf Branch `mac-test`) |
| Online-Lobby (Cloudflare Worker) | `lobby-worker/` | `npx wrangler deploy` (kostenloser Workers-Plan reicht) |

Das mitgelieferte `patch/net.elf` lässt sich bytegleich aus `patch/src` bauen. GitHub Actions baut bei jedem Push
alles automatisch. Entwickler-Notizen – Aufbau des Projekts, Release-Ablauf, Lobby-Deploy, Test-Werkzeuge – stehen
in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md), Notizen zu den Interna des Spiels und zum Protokoll in
[`docs/RE_NOTES.md`](docs/RE_NOTES.md).

## Bekannte Einschränkungen

* Nur die **europäische** Version (`B6OP`) wird unterstützt.
* Der veröffentlichte Launcher läuft nur unter Windows (eine macOS-Version ist im Test; der Server läuft überall).
* Die Vorausberechnung kennt keine Wände: Bei hohem Ping erscheint ein Auto, das mit Vollgas gegen eine Wand
  fährt, kurz etwas darin, bevor es zurückgleitet. Ohne Vorausberechnung hinge es um dieselbe Strecke hinterher.
* Online-Räume lassen sich nicht über mobile Daten oder hinter sehr strengem NAT hosten (Beitreten geht) – dann
  Tailscale nutzen.
* Echte DS-Hardware ist nicht getestet.
* Der Online-Patch teilt sich die 4 MB Arbeitsspeicher des DS mit dem Spiel. Seit Beta 7 braucht er 83 KB; mit mehr
  ging zu viert auf Autovia der Speicher aus. Stürzt das Spiel ab, erscheint ein blauer Absturz-Bildschirm mit
  Details – bitte einen Screenshot schicken.
* Mit den OpenGL-Renderern zeigt melonDS in diesem Spiel manchmal ein schwarzes Bild (auch offline, nach 10–50
  Minuten). Dann in den Launcher-Einstellungen auf den Software-Renderer wechseln.
* Rennen erscheinen nur im Profil, solange der Server, auf dem sie gefahren wurden, noch läuft.

## Mithelfen

* 🐞 **Fehler:** Ein [Issue](../../issues) öffnen und beschreiben, was passiert ist. Savestates (`Shift+F1` in
  melonDS) und die Dateien `user\launcher_log.txt`, `user\crash_log.txt` (Launcher-Abstürze) und
  `server\server_log.txt` helfen sehr – aber bitte keine ROMs
  hochladen.
* 🌍 **Community-Server / Netzwerk-Ideen:** siehe [Netzwerk](#netzwerk).
* 🌐 **Übersetzungen:** Alle Texte des Launchers stehen in `launcher/ui/i18n.js`.

## Danksagung

* [melonDS](https://melonds.kuribo64.net) – der mitgelieferte Nintendo-DS-Emulator
  (GPL-3.0, Quellcode: [github.com/melonDS-emu/melonDS](https://github.com/melonDS-emu/melonDS)). Unveränderter
  offizieller Build.
* [pywebview](https://pywebview.flowrl.com), [PySDL2](https://github.com/py-sdl/py-sdl2), [PyInstaller](https://pyinstaller.org)
* Online-Lobby auf [Cloudflare Workers](https://workers.cloudflare.com); öffentliche Adressen über die STUN-Server von Cloudflare und Google

## Lizenz

Race-O-Rama Online ist freie Software unter der **GNU General Public License v3.0** – siehe [`LICENSE`](LICENSE).

## Rechtlicher Hinweis

**Dieses Repository und seine Downloads enthalten und verbreiten keine urheberrechtlich geschützten Spieldaten.**
Keine ROMs, keine Spieldateien, keine Spielstände, keine BIOS- oder Firmware-Dateien und keine Grafiken, Logos,
Figuren, Musik oder anderen Inhalte der Rechteinhaber. Das Logo und alle Grafiken des Launchers sind eigene Werke.

Alles, was hier verbreitet wird, ist eigener Code: ein Patch, ein Launcher und ein Server. Zum Spielen brauchst du
deine eigene, legal erworbene Kopie des Spiels. Der Launcher wendet den Patch lokal auf deinem Computer auf deine
eigene Kopie an; das Ergebnis wird nie hochgeladen oder weitergegeben.

Race-O-Rama Online ist ein nicht-kommerzielles Fanprojekt und steht in **keiner Verbindung zu** Disney, Pixar,
THQ, Nintendo oder anderen Rechteinhabern und wird von ihnen weder unterstützt noch gesponsert oder genehmigt.
*Cars* und *Cars Race-O-Rama* sind Marken ihrer jeweiligen Inhaber; *Nintendo DS* ist eine Marke von Nintendo.
Alle Marken werden nur zur Kennzeichnung verwendet. Falls du Rechteinhaber bist und Bedenken hast, öffne bitte
ein Issue – wir reagieren umgehend.
