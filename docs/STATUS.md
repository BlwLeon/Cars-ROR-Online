# Projektstand

Stand: 14. Dezember 2026 · Launcher **1.0.0-beta9** · Mod **R17** · Ranked-Bot auf dem Pi in Betrieb.
Diese Datei ist das Gedächtnis zwischen Sitzungen: nach größeren Änderungen aktualisieren.

## Was fertig ist

* **Online ohne VPN** (seit Beta 6): Host startet den Server mit *Auch online anbieten*, bekommt einen 4-stelligen
  Raumcode; Mitspieler treten über die öffentliche Raumliste oder den Code bei (STUN + UDP Hole Punching über den
  Lobby-Worker, Renndaten direkt zwischen den PCs). Tailscale/VPN/LAN funktionieren weiterhin.
* **Bis zu 4 Spieler**, Lockstep über Data Sharing, **Vorausberechnung der Gegner** (Beta 6, abschaltbar).
* **Ranked-Modus** (Beta 7) über den Community-Discord: Queue, Lobby-Kanäle, FFA/2v2, Streckenpakete, automatische
  Wertung über den Lobby-Worker, MMR, Rollen Bronze → Diamond. Details: `docs/RANKED.md`.
* **Absturz-Bildschirm** (blau, mit Registern) statt Schwarzbild, falls der Patch abstürzt (Beta 7, `crash.c`).
* **Updater** (Beta 8): sucht beim Start nach einem neuen GitHub-Release, zeigt die Patch Notes (in der
  Launcher-Sprache), lädt, prüft SHA-256, tauscht die Dateien und startet neu. `user/` bleibt. Unter Windows
  getestet. Auf dem Mac nur Hinweis + Link (Absicht).
* **Website** auf GitHub Pages (`website/`): Download-Knopf (holt immer das neueste Release über die API),
  Installations-Anleitung mit Launcher-Screenshots, Online spielen, Ranked, Hilfe/FAQ, EN/DE.

## Verlauf der Betas (Kurzfassung, Details in `docs/release-notes/`)

| Version | Kern |
|---|---|
| beta1 | Erste öffentliche Beta, Spielen über Tailscale/VPN/LAN |
| beta2–3 | Stabilität aus den ersten 4-Spieler-Runden |
| beta4–5 | Positionsversatz/Desyncs bei WLAN und weiten Entfernungen (lokal mit simuliertem WLAN nachgestellt) |
| beta6 | Online-Räume ohne VPN, Vorausberechnung der Gegner, viele Launcher-Verbesserungen |
| beta7 | Ranked-Modus, Autovia-Absturz zu viert behoben (Speicher R15 142 KB → R16 83 KB), Firewall-Hinweis, eigene Zertifikate (certifi) |
| beta8 | Updater, eigener Oberflächen-Port pro Installation, neuer Discord-Link |
| beta9 | Time Trial (offline üben, ohne Server), Mod R17 |

Beta 7 und Beta 8 spielen zusammen (beide R16). **Beta 9 (R17) sieht Räume von Beta 8 nicht mehr** – der Updater bringt
alle beim nächsten Start auf Beta 9. Auf Beta 8 musste jeder einmal per Zip umsteigen; danach
laufen Updates über den Updater.

## Offen / als Nächstes

* **Time Trial-Knopf** (Beta 9, R17, vom Inhaber getestet: funktioniert): Knopf neben *Raum beitreten* startet das Spiel offline mit dem
  Online-Profil direkt im Hauptmenü, ohne Server. Patch-Änderung klein (`qol.c`, Modus 4) → `./patch/build.sh` muss laufen und
  `patch/net.elf` neu eingecheckt werden; MOD_VER ist auf R17 erhöht (beta8-Räume sind dann nicht mehr sichtbar).

* Der Inhaber hat **weitere Funktionen im Kopf**, die vor dem Mac-Test kommen sollen – nachfragen, nicht raten.
* **Mac-Test** steht aus. Branch `mac-test` ist noch auf dem Stand von Beta 7 (ohne Updater). Vor dem Test
  `mac-test` auf den aktuellen `main` bringen (Freigabe!) und neu bauen lassen. Erst danach Mac ins Release.
* **1.0.0** nach ungefähr Beta 10. Dafür vorgesehen: Ranked-Saisons (Archiv der Endtabelle), Mac-Version.
* Feedback zum **Ruckeln der Gegner** sammeln; Playtest der Vorausberechnung an verschiedenen Anschlüssen.
* OpenGL-Schwarzbild in melonDS (auch offline) – Ursache bei melonDS, im Launcher als Hinweis (Software-Renderer).
* Evtl. Durchdringung bei Wandtreffern verkleinern (Teil-Vorausberechnung) – erst nach Playtest entscheiden.
* Speicherbudget des Patches im Blick behalten (`docs/RE_NOTES.md`, „R16“).

## Getroffene Entscheidungen (mit Grund)

* **Hotfixes nur als Release** (nächste Beta), nicht direkt aus `main`: der Launcher ist ein gebautes Programm,
  Releases haben Prüfsumme und festen Stand. Kein `beta8.1`-Schema (Updater würde es nicht anbieten).
* **Updater nur unter Windows automatisch:** Mac-App-Pakete ohne Signatur machen beim Austausch Ärger (Quarantäne).
* **Kein PowerShell im Updater:** ein verstecktes PowerShell-Skript wurde beim Test nicht ausgeführt
  (vermutlich Virenscanner); cmd + robocopy funktioniert.
* **Bot läuft auf dem Raspberry Pi 3** des Inhabers statt bei einem kostenlosen Hoster (dauerhafter Speicher für
  die SQLite-Datenbank, keine Portfreigabe nötig – der Bot verbindet sich nur nach außen).
* **Start-MMR 1000**, Ränge Bronze 0 / Silver 900 / Gold 1100 / Platinum 1300 / Diamond 1500.
* **Punkte 15/11/7/2:** im 2v2 verlieren Platz 1+4 (17) knapp gegen 2+3 (18), ohne FFA zu verzerren.
* Ranked-**Saisons** erst zu 1.0.0.

## Bekannte Eigenheiten (kein Fehler der Mod)

* melonDS 1.1.0 stürzt mit mehreren Instanzen in einem Prozess + Netzwerk ab → für Tests getrennte Ordner.
* Hosten über Mobilfunk (CGNAT) geht nicht, Beitreten schon. Kein Relay (Worker können kein UDP).
* Discord-Einladungen laufen standardmäßig nach 7 Tagen ab – der aktuelle Link ist dauerhaft.
