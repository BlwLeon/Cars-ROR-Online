#!/usr/bin/env python3
"""Cars Race-O-Rama Online - Server (Milestone 2).

Start:   python server.py                    (UDP-Port 27015)
         python server.py 12345              (anderer Port)
         python server.py --lag 150 --jitter 30 --loss 5
                                             (schlechte Verbindung simulieren: +150 ms Ping,
                                              +-30 ms Schwankung, 5 % Paketverlust je Richtung)

Der Server verwaltet Räume (ein Host + bis zu 3 Mitspieler) und leitet
Lobby-Nachrichten (zuverlässig) und Renndaten (Data Sharing, unzuverlässig) weiter.
"""
import socket, struct, sys, time, select, argparse, heapq, random, json, subprocess, shutil, os, threading

ap = argparse.ArgumentParser(description="Cars Race-O-Rama Online Server")
ap.add_argument("port", nargs="?", type=int, default=27015)
ap.add_argument("--name", default=None, help="Servername, der bei der Server-Suche angezeigt wird (Standard: PC-Name)")
ap.add_argument("--lag", type=float, default=0, help="zusätzlicher Ping in ms (Hin+Rück)")
ap.add_argument("--jitter", type=float, default=0, help="zufällige Schwankung in ms je Paket")
ap.add_argument("--loss", type=float, default=0, help="Paketverlust in Prozent je Richtung")
ap.add_argument("--logdir", default=None, help="Ordner für server_log.txt / server_portlog.txt")
ap.add_argument("--spike", type=float, default=0, help="WLAN-Aussetzer: so viele pro Minute und Spieler (je 0,2-1,5 s alles verzögert)")
ap.add_argument("--show-ips", action="store_true", help="Konsole zeigt IP-Adressen und MACs (Log-Datei enthält sie immer)")
ap.add_argument("--lobby", default=None, help="Online-Lobby (https://...workers.dev): Raum ohne VPN anbieten")
ap.add_argument("--ranked", default=None, metavar="CODE",
                help="Ranked-Code vom Discord-Bot: Rennergebnisse gehen über die Lobby an den Bot (braucht --lobby)")
ap.add_argument("--private", action="store_true", help="mit --lobby: nicht in der öffentlichen Liste, nur per Raumcode")
ARGS = ap.parse_args()
PORT = ARGS.port
SIM = ARGS.lag > 0 or ARGS.jitter > 0 or ARGS.loss > 0 or ARGS.spike > 0
PROTO_VER = 2
MOD_VER = "R16"                        # Stand der Mod (ROM-Patch + Server)
SERVER_NAME = (ARGS.name or socket.gethostname())[:32]
SERVER_SID = "%08x" % random.getrandbits(32)        # erkennt denselben Server unter mehreren Adressen
INFO_REQ, INFO_RES = b"CRRO-INFO?", b"CRRO-INFO!"   # "Fußabdruck" für Server-Suche / Launcher
HIST_REQ, HIST_RES = b"CRRO-HIST?", b"CRRO-HIST!"   # Rennverlauf eines Spielers (MAC) für das Launcher-Profil
MARK_REQ = b"CRRO-MARK "                             # Messfahrt (tools/ds_messfahrt.py): Abschnittsmarke
HDR = 10
M_HELLO, M_WELCOME, M_PING, M_PONG, M_RESET = 1, 2, 3, 4, 5
M_HOST_OPEN, M_HOST_UPDATE, M_HOST_CLOSE, M_LIST_REQ, M_LIST = 16, 17, 18, 19, 20
M_JOIN_REQ, M_JOIN_RES, M_PEER_JOIN, M_PEER_LEFT, M_LEAVE, M_PORT, M_PORT_U = 21, 22, 23, 24, 25, 26, 27
M_DS = 30
NAMES = {1: 'HELLO', 3: 'PING', 16: 'HOST_OPEN', 17: 'HOST_UPDATE', 18: 'HOST_CLOSE', 19: 'LIST_REQ',
         21: 'JOIN_REQ', 25: 'LEAVE', 26: 'PORT', 30: 'DS'}
RESEND_MIN = 0.15  # Sekunden bis zur Wiederholung unbestätigter Nachrichten (mindestens; sonst 1,5 x Ping)
TIMEOUT = 8.0      # Sekunden ohne Lebenszeichen -> Spieler entfernt
STUCK_AFTER = 20.0 # Sekunden ohne Bestätigungs-Fortschritt bei offenen Nachrichten -> Verbindung zurücksetzen
DGRAM_MAX = 640

# Log-Datei pro Sitzung (liegt neben server.py bzw. in --logdir)
import os
_HERE = ARGS.logdir or os.path.dirname(sys.executable if getattr(sys, "frozen", False) else os.path.abspath(__file__))
os.makedirs(_HERE, exist_ok=True)
LOGPATH = os.path.join(_HERE, "server_log.txt")
# die letzten 5 Sitzungen aufheben (server_log.1.txt = vorige Sitzung ...), damit ein Problem nach einem
# Neustart des Servers noch nachvollziehbar ist
for _base in ("server_log", "server_portlog"):
    for _i in range(5, 0, -1):
        _src = os.path.join(_HERE, f"{_base}.txt" if _i == 1 else f"{_base}.{_i - 1}.txt")
        try:
            if os.path.exists(_src): os.replace(_src, os.path.join(_HERE, f"{_base}.{_i}.txt"))
        except OSError: pass
try: LOGF = open(LOGPATH, "w", encoding="utf-8", buffering=1)
except OSError: LOGF = None
# Spielnachrichten (Lobby, Namen, Ergebnisse) für die spätere Auswertung im Launcher-Verlauf
try: PORTF = open(os.path.join(_HERE, "server_portlog.txt"), "w", encoding="utf-8", buffering=1)
except OSError: PORTF = None
def portlog(c, port, dest, payload):
    if PORTF and c.room:
        try: PORTF.write(f"{time.time():.3f} r{c.room.id} a{c.aid} p{port} d{dest:x} {bytes(payload).hex()}\n")
        except OSError: pass
def _no_quickedit():
    """Windows-Konsole: Markierungsmodus (QuickEdit) aus. Ein Klick ins Serverfenster startet sonst eine
    Textauswahl, und die nächste Ausgabe blockiert den GANZEN Server, bis man Enter/Esc drückt - für die Spieler
    sieht das wie ein eingefrorenes Rennen aus, das sich nur mit einem Server-Neustart löst."""
    if os.name != "nt": return
    try:
        import ctypes
        k = ctypes.windll.kernel32
        h = k.GetStdHandle(-10)                      # STD_INPUT_HANDLE
        mode = ctypes.c_uint32()
        if k.GetConsoleMode(h, ctypes.byref(mode)):
            k.SetConsoleMode(h, (mode.value & ~0x0040) | 0x0080)   # ENABLE_QUICK_EDIT_MODE aus, EXTENDED_FLAGS an
    except Exception:
        pass
_no_quickedit()
# Konsole (und server_console.txt für die Konsole im Launcher): ohne IP-Adressen und MACs, Spieler mit Namen.
# Die Log-Datei server_log.txt behält alles (zur Fehlersuche).
try: CONF = open(os.path.join(_HERE, "server_console.txt"), "w", encoding="utf-8", buffering=1)
except OSError: CONF = None
import re as _re
_RE_FROM = _re.compile(r"\s+von\s+\d{1,3}(?:\.\d{1,3}){3}:\d+")
_RE_MOVE = _re.compile(r"\d{1,3}(?:\.\d{1,3}){3}:\d+\s*->\s*\d{1,3}(?:\.\d{1,3}){3}:\d+")
_RE_PLAYER = _re.compile(r"#(\d+) \(([0-9A-F]{2}(?::[0-9A-F]{2}){5})\)")
_RE_MAC = _re.compile(r"\b([0-9A-F]{2}(?::[0-9A-F]{2}){5})\b")
def _name_of(m):
    try: return names.get(bytes.fromhex(m.replace(":", "")))
    except (ValueError, NameError): return None
def public(msg):
    if ARGS.show_ips: return msg
    msg = _RE_FROM.sub("", msg)
    msg = _RE_MOVE.sub("neue Adresse", msg)
    msg = _RE_PLAYER.sub(lambda m: (_name_of(m.group(2)) or "Spieler") + f" (#{m.group(1)})", msg)
    return _RE_MAC.sub(lambda m: _name_of(m.group(1)) or "Spieler", msg)
def log(msg):
    ts = time.strftime("[%H:%M:%S] ")
    if LOGF:
        try: LOGF.write(ts + msg + "\n")
        except OSError: pass
    pub = ts + public(msg)
    try: print(pub, flush=True)
    except (OSError, ValueError): pass        # ohne Konsole (im Launcher gestartet)
    if CONF:
        try: CONF.write(pub + "\n")
        except OSError: pass
def mac(b): return ":".join(f"{x:02X}" for x in b)

class Client:
    def __init__(self, cid, addr, macaddr):
        self.id, self.addr, self.mac = cid, addr, macaddr
        self.nonce = None
        self.last = time.time()
        self.tx_seq, self.rx_expect = 1, 1
        self.unacked = {}          # seq -> [type, data, last_sent, sacked]
        self.ack_progress = time.time()   # letzter Fortschritt bei den Bestätigungen (Wächter gegen Hänger)
        self.diag = None; self.rtt_ms = None
        self.unrel = []            # (type, data, seq)
        self.ooo = {}              # zu früh angekommene zuverlässige Nachrichten: seq -> (type, data)
        self.rtt = 0.0
        self.need_ack = False
        self.room = None; self.aid = None
        self.stats = {'port_in': 0, 'ds_in': 0}
    def name(self): return f"#{self.id} ({mac(self.mac)})"
    def send_rel(self, t, data):
        self.unacked[self.tx_seq] = [t, bytes(data), 0.0, False]; self.tx_seq = (self.tx_seq + 1) & 0xFFFF or 1
    def send_unrel(self, t, data, seq=0): self.unrel.append((t, bytes(data), seq))

class Room:
    def __init__(self, rid, host):
        self.id, self.host = rid, host
        self.members = {0: host}
        self.ggid = self.tgid = 0; self.entry = 1; self.maxent = 3; self.attr = 1; self.ug = b''
        self.chan = 1; self.pmax = 0x200; self.cmax = 0x22
        self.race = None           # laufendes Rennen: {"start", "last", "macs", "res"}
        self.last_race = None      # zuletzt beendetes Rennen (für nachträgliche Zielmeldungen)
        self.sel = None            # (Strecke, Runden) aus der Lobby-Auswahl des Hosts (Port 13, Typ 0x04)
    def update(self, d):
        self.ggid, self.tgid, self.entry, self.maxent, self.attr, uglen, self.chan = struct.unpack_from('<IHBBBBB', d, 0)
        self.pmax, self.cmax = struct.unpack_from('<HH', d, 12)
        self.ug = bytes(d[16:16 + uglen])

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
try:
    sock.bind(("0.0.0.0", PORT))
except OSError as e:
    log(f"FEHLER: UDP-Port {PORT} ist belegt - läuft schon ein Server (oder ein anderes Programm auf diesem Port)? ({e})")
    sys.exit(2)

# ---- Netzwerk-Simulator (Verzögerung / Schwankung / Verlust) ----
sim_q = []      # (zeit, nr, richtung, daten, adresse)
sim_n = 0
spike_until = {}   # Adresse -> Ende des aktuellen Aussetzers
spike_next = {}
def sim_delay(addr=None):
    d = (ARGS.lag / 2 + random.uniform(0, ARGS.jitter)) / 1000.0
    if ARGS.spike > 0 and addr is not None and addr[0] == "127.0.0.1":
        now = time.time()
        if now >= spike_next.setdefault(addr, now + random.expovariate(ARGS.spike / 60.0)):
            spike_until[addr] = now + random.uniform(0.2, 1.5)
            spike_next[addr] = spike_until[addr] + random.expovariate(ARGS.spike / 60.0)
        if now < spike_until.get(addr, 0): d += spike_until[addr] - now   # alles hängt, kommt danach gebündelt
    return d
def send_dgram(data, addr):
    global sim_n
    if not SIM: sock.sendto(data, addr); return
    if random.random() * 100 < ARGS.loss: return
    sim_n += 1; heapq.heappush(sim_q, (time.time() + sim_delay(addr), sim_n, 'out', bytes(data), addr))
def info_reply(addr):
    info = {"game": "Cars Race-O-Rama Online", "mod": MOD_VER, "proto": PROTO_VER, "name": SERVER_NAME,
            "port": PORT, "sid": SERVER_SID, "players": len(clients),
            "rooms": [{"id": r.id, "players": len(r.members), "max": r.maxent + 1, "open": bool(r.entry)}
                      for r in rooms.values()]}
    try: sock.sendto(INFO_RES + json.dumps(info).encode("utf-8"), addr)
    except OSError: pass
# ---- Rennverlauf (für die Profil-Statistik im Launcher) ----
# Namen kommen aus der Lobby (Port 12, Typ 02: [02 00][MAC 6][6 Bytes][Name UTF-16]).
# Ein Rennen = Zeitraum, in dem Renndaten (M_DS) fließen. Platzierungen: noch offen (Ergebnis-Nachricht
# muss erst aus einem Mitschnitt bestimmt werden) -> "place": None.
names = {}         # MAC-bytes -> Fahrername
races = []         # [{"time", "server", "track", "players": [{"name","mac","place"}]}]
DNF_CS = 599999    # 99:59.99 - so zählt das Spiel eigentlich Ausgezählte
def learn_result(r, payload):
    """Port 13, Typ 0x0E = Zielmeldung: [0E][aid][u32 Gesamtzeit 1/100 s][u32 Runden ...].
    Der Host leitet die Meldungen der Clients an alle weiter -> pro aid nur einmal zählen.
    Gibt die (ggf. korrigierte) Nachricht zum Weiterleiten zurück: Ausgezählte bekommen 99:59.99 statt der
    Zufallszeit, sonst setzt das Spiel sie auf 1-Runden-Strecken im Ergebnis-Bildschirm auf Platz 1."""
    p = bytes(payload)
    if len(p) < 6 or p[0] != 0x0E: return payload
    rc = r.race or (r.last_race if r.last_race and time.time() - r.last_race["last"] < 15 else None)
    m = r.members.get(p[1] & 3)
    if not rc or not m: return payload
    if m.mac not in rc["res"]:
        t, now, arr = struct.unpack_from('<I', p, 2)[0], time.time(), rc.get("arr", {})
        if arr and rc.get("nlaps") == 1:   # nur 1-Runden-Strecken: dort ist die Ersatzzeit des Spiels Unsinn
            first = min(arr, key=arr.get); win_t = rc["res"][first]
            dnf = t < win_t or t > win_t + (now - arr[first] + 1.0) * 100
        else:
            dnf = False
        rc.setdefault("dnf_rw", {})[m.mac] = dnf
        if dnf: log(f"Raum {r.id}: {names.get(m.mac) or m.name()} ausgezählt (Spiel meldete {t / 100:.2f} s) -> 99:59.99")
        v = [struct.unpack_from('<I', p, o)[0] for o in range(2, len(p) - 3, 4)]   # Gesamt, beste Runde, Runden...
        rc["res"][m.mac] = v[0]
        rc.setdefault("arr", {})[m.mac] = time.time()
        rc["laps"][m.mac] = {"best_cs": v[1] if len(v) > 1 else None, "laps_cs": [x for x in v[2:] if x]}
        if rc is r.last_race: rc["entry_fix"](rc)
    if rc.get("dnf_rw", {}).get(m.mac):
        p = p[:2] + struct.pack('<I', DNF_CS) + p[6:]
    return p
def _places(rc):
    """Ziel/Ausgezählt bestimmen. Das Spiel beendet das Rennen ~10 s nach dem ERSTEN Fahrer im Ziel und schickt
    dann für alle anderen eine Ersatzzeit - die kann zufällig sein (bei 1-Runden-Strecken sogar KLEINER als die
    des Siegers). Gültig ist daher nur, wer innerhalb des Zeitfensters zwischen erster und letzter Zielmeldung
    ins Ziel kam: Siegerzeit <= Zeit <= Siegerzeit + Fenster. Alle anderen: ausgezählt (DNF), hinter den Fahrern im Ziel."""
    res, arr = rc["res"], rc.get("arr", {})
    out = {}
    if res and rc.get("nlaps") != 1:
        # Mehrrunden-Strecken: das Spiel rechnet für Nicht-Angekommene eine faire Zeit hoch -> übernehmen.
        # Nur offensichtlich kaputte Werte (über 1 Stunde) gelten als ausgezählt.
        ok = {m: t for m, t in res.items() if t < 360000}
        order = sorted(ok, key=ok.get) + sorted((m for m in res if m not in ok), key=lambda m: arr.get(m, 0))
        for i, m in enumerate(order):
            out[m] = {"place": i + 1, "time_cs": res[m] if m in ok else None, "dnf": m not in ok}
    elif res:
        first = min(arr, key=arr.get) if arr else min(res, key=res.get)
        win_t = res[first]
        window = (max(arr.values()) - arr[first]) if arr else 0
        fin = {m: t for m, t in res.items() if m == first or (win_t <= t <= win_t + (window + 1.0) * 100)}
        # Ausgezählte nach der Ersatzzeit des Spiels ordnen (vermutlich hochgerechnet); unsinnige (< Sieger) ans Ende
        order = sorted(fin, key=fin.get) + sorted((m for m in res if m not in fin), key=lambda m: (res[m] < win_t, res[m]))
        for i, m in enumerate(order):
            out[m] = {"place": i + 1, "time_cs": res[m] if m in fin else None, "dnf": m not in fin}
    for m in rc["macs"]:
        if m not in out: out[m] = {"place": None, "time_cs": None, "dnf": True}
    return out
def learn_selection(r, payload):
    """Port 13, Typ 0x04 vom Host: [04][09][Strecke][Variante][Runden]... (vor jedem Rennen)."""
    p = bytes(payload)
    if len(p) >= 5 and p[0] == 0x04:
        if r.sel != (p[2], p[4], p[3]):
            log(f"Raum {r.id}: Host hat gewählt: STRECKE {p[2]} Variante {p[3] + 1} ({p[4]} Runde{'n' if p[4] != 1 else ''})")
        r.sel = (p[2], p[4], p[3])
def learn_name(payload):
    p = bytes(payload)
    if len(p) >= 16 and p[0] == 0x02:
        raw = p[14:14 + 20]
        n = raw.decode("utf-16-le", "replace").split("\0")[0].strip()
        if n and n.isprintable(): names[p[2:8]] = n[:10]
def race_tick(now):
    for r in rooms.values():
        rc = r.race
        if rc and now - rc["last"] > 4.0:
            r.race = None
            dur = rc["last"] - rc["start"]
            if dur >= 20 and len(rc["macs"]) >= 2 and rc["res"]:   # ohne Zielmeldung (abgebrochen) nicht zählen
                e = {"time": time.strftime("%Y-%m-%d %H:%M", time.localtime(rc["start"])), "server": SERVER_NAME,
                     "track": rc["track"], "variant": rc["variant"], "laps": rc["nlaps"], "duration": int(dur), "players": []}
                rc["entry"] = e
                def fix(rc):        # Plätze aus den Zielzeiten (spät eintreffende Meldungen werden nachgetragen)
                    rc["entry"]["players"] = [dict(p, mac=mac(m), **rc["laps"].get(m, {})) for m, p in _places(rc).items()]
                rc["entry_fix"] = fix; fix(rc)
                r.last_race = rc
                races.append(e); del races[:-500]
                if ARGS.ranked:     # Ergebnis nach der Nachfrist (späte Zielmeldungen) an den Ranked-Bot
                    ranked_due.append((now + RANKED_GRACE, e))
                log(f"Raum {r.id}: Rennen beendet ({int(dur)} s, " + ", ".join(
                    f"{names.get(bytes.fromhex(p['mac'].replace(':', ''))) or p['mac']} Platz {p['place'] or '-'}" for p in e["players"]) + ")")
            if PORTF: PORTF.write(f"{now:.3f} r{r.id} RACE END {dur:.1f}s\n")
def hist_reply(data, addr):
    # Anfrage: "CRRO-HIST?" + MAC [+ "|" + Fahrername]. Der Launcher kennt den Namen seines Online-Profils;
    # aus dem Spiel kommt nur der Name des Hosts (Port 12), Clients schicken ihren nicht über einen Port.
    q = data[len(HIST_REQ):].decode("utf-8", "replace").strip()
    want, _, nm = q.partition("|")
    want = want.strip().upper()
    try:
        mb = bytes.fromhex(want.replace(":", ""))
        nm = "".join(ch for ch in nm if ch.isalnum())[:10]
        if len(mb) == 6 and nm: names[mb] = nm
    except ValueError:
        pass
    res = []
    for e in races:
        if any(p["mac"] == want for p in e["players"]):
            e2 = dict(e); e2["players"] = [dict(p, name=names.get(bytes.fromhex(p["mac"].replace(":", ""))) or p["mac"])
                                           for p in e["players"]]
            res.append(e2)
    res = res[-100:]
    try: sock.sendto(HIST_RES + json.dumps({"sid": SERVER_SID, "races": res}).encode("utf-8"), addr)
    except OSError: pass
# ---- Online-Lobby: STUN + WebSocket zum Lobby-Worker + UDP Hole Punching (nur Standardbibliothek) ----
PUNCH = b"RORM-PUNCH"
STUN_MAGIC = 0x2112A442
STUN_SERVERS = [("stun.cloudflare.com", 3478), ("stun.l.google.com", 19302)]
if os.environ.get("RORM_STUN"):    # nur für Tests
    STUN_SERVERS = [(os.environ["RORM_STUN"].split(":")[0], int(os.environ["RORM_STUN"].split(":")[1]))]
lobby_state = {"public": None, "code": None, "tid": None, "status": "verbinde"}
def stun_parse(data):
    if len(data) < 20 or struct.unpack_from(">HHI", data)[0] != 0x0101: return None
    if struct.unpack_from(">I", data, 4)[0] != STUN_MAGIC: return None
    o, end = 20, min(len(data), 20 + struct.unpack_from(">H", data, 2)[0])
    while o + 4 <= end:
        at, al = struct.unpack_from(">HH", data, o); v = data[o + 4:o + 4 + al]
        if at in (0x0020, 0x8020) and len(v) >= 8 and v[1] == 1:
            port = struct.unpack_from(">H", v, 2)[0] ^ (STUN_MAGIC >> 16)
            return socket.inet_ntoa(struct.pack(">I", struct.unpack_from(">I", v, 4)[0] ^ STUN_MAGIC)), port
        o += 4 + ((al + 3) & ~3)
    return None
def stun_send():
    tid = os.urandom(12); lobby_state["tid"] = tid
    for host, port in STUN_SERVERS:
        try: sock.sendto(struct.pack(">HHI", 1, 0, STUN_MAGIC) + tid, (socket.gethostbyname(host), port))
        except OSError: pass
def lobby_write_status():
    try:
        with open(os.path.join(_HERE, "lobby_status.json"), "w", encoding="utf-8") as f:
            json.dump({"code": lobby_state["code"], "status": lobby_state["status"], "public": not ARGS.private,
                       "ranked": lobby_state.get("ranked"),
                       "addr": lobby_state["public"], "time": time.time()}, f)
    except OSError: pass
class MiniWS:
    """Minimaler WebSocket-Client (Text-Frames) über TLS - reicht für die Lobby."""
    def __init__(self, url):
        import ssl, base64, urllib.parse
        u = urllib.parse.urlparse(url.replace("https://", "wss://").replace("http://", "ws://"))
        host, port = u.hostname, u.port or (443 if u.scheme == "wss" else 80)
        raw = socket.create_connection((host, port), timeout=15)
        if u.scheme == "wss":
            # System-Zertifikate + certifi (Mac-App kennt die System-Zertifikate nicht, Windows hat manchmal
            # ein veraltetes Stammzertifikat-Lager -> "certificate verify failed")
            ctx = ssl.create_default_context()
            try:
                import certifi; ctx.load_verify_locations(cafile=certifi.where())
            except Exception:
                pass
            self.s = ctx.wrap_socket(raw, server_hostname=host)
        else:
            self.s = raw
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {u.path or '/'} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: RORM-Server\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            c = self.s.recv(1024)
            if not c: raise OSError("Lobby: Verbindung abgelehnt")
            head += c
        if b" 101 " not in head.split(b"\r\n")[0]: raise OSError("Lobby: " + head.split(b"\r\n")[0].decode(errors="replace"))
        self.buf = head.split(b"\r\n\r\n", 1)[1]
        self.lock = threading.Lock()
    def send(self, text, op=1):
        b = text.encode() if isinstance(text, str) else text
        mask = os.urandom(4)
        hdr = bytes([0x80 | op]) + (bytes([0x80 | len(b)]) if len(b) < 126 else bytes([0x80 | 126]) + struct.pack(">H", len(b)))
        with self.lock: self.s.sendall(hdr + mask + bytes(x ^ mask[i & 3] for i, x in enumerate(b)))
    def _need(self, n):
        while len(self.buf) < n:
            c = self.s.recv(4096)
            if not c: raise OSError("Lobby: Verbindung getrennt")
            self.buf += c
    def recv(self):
        while True:
            self._need(2); op, ln = self.buf[0] & 15, self.buf[1] & 127; o = 2
            if ln == 126: self._need(4); ln = struct.unpack_from(">H", self.buf, 2)[0]; o = 4
            elif ln == 127: self._need(10); ln = struct.unpack_from(">Q", self.buf, 2)[0]; o = 10
            self._need(o + ln); data, self.buf = self.buf[o:o + ln], self.buf[o + ln:]
            if op == 8: raise OSError("Lobby: Verbindung geschlossen")
            if op == 9: self.send(data, 10); continue
            if op == 1: return data.decode(errors="replace")
    def close(self):
        try: self.s.close()
        except OSError: pass
lobby_ws = [None]
# ---- Ranked: Rennergebnisse über die Lobby an den Discord-Bot ----
RANKED_GRACE = 16.0      # s nach Rennende warten: Zielmeldungen später Fahrer werden noch nachgetragen (entry_fix)
ranked_due = []          # (fällig, Rennen)
ranked_n = [0]
def ranked_payload(e):
    ranked_n[0] += 1
    pl = []
    for p in e["players"]:
        mb = bytes.fromhex(p["mac"].replace(":", ""))
        pl.append({"mac": p["mac"], "name": names.get(mb) or "", "place": p.get("place"), "time_cs": p.get("time_cs"),
                   "dnf": bool(p.get("dnf")), "best_cs": p.get("best_cs"), "laps_cs": p.get("laps_cs") or []})
    return {"t": "race", "race": {"id": f"{SERVER_SID}-{ranked_n[0]}", "track": e.get("track"), "variant": e.get("variant"),
                                  "laps": e.get("laps"), "duration": e.get("duration"), "time": e.get("time"),
                                  "server": SERVER_NAME, "mod": MOD_VER, "players": pl}}
def lobby_players(n):
    lobby_state["players"] = n          # wird vom Lobby-Thread gesendet (SSL-Socket nur aus einem Thread)
def punch(addr):
    def run():
        for _ in range(25):                     # ~5 s lang, bis die Gegenseite durch ist
            try: sock.sendto(PUNCH, addr)
            except OSError: pass
            time.sleep(0.2)
    threading.Thread(target=run, daemon=True).start()
def lobby_thread():
    import urllib.parse
    url = ARGS.lobby.rstrip("/") + "/host"
    lan = None
    try:
        t = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); t.connect(("1.1.1.1", 80)); lan = t.getsockname()[0]; t.close()
    except OSError: pass
    backoff = 5
    while True:
        # öffentliche Adresse des Server-Sockets (gleiche Router-Zuordnung wie später fürs Spiel)
        lobby_state["public"] = None
        for _ in range(6):
            stun_send(); time.sleep(0.5)
            if lobby_state["public"]: break
        if not lobby_state["public"]:
            lobby_state["status"] = "keine öffentliche Adresse (STUN)"; lobby_write_status()
            log("Lobby: öffentliche Adresse nicht ermittelbar (STUN) - neuer Versuch später"); time.sleep(60); continue
        try:
            ws = MiniWS(url); lobby_ws[0] = ws
            ip, port = lobby_state["public"]
            ws.send(json.dumps({"t": "host", "name": SERVER_NAME, "ip": ip, "port": port, "lan": lan, "lport": sock.getsockname()[1], "ver": MOD_VER,
                                "players": sum(len(r.members) for r in rooms.values()), "max": 4, "public": not ARGS.private}))
            backoff = 5
            ws.s.settimeout(3)
            last_stun = last_ping = time.time(); sent_n = None
            while True:
                while lobby_state["code"] and lobby_state.get("out"):
                    ws.send(lobby_state["out"][0]); lobby_state["out"].pop(0)
                if lobby_state["code"] and lobby_state.get("players") is not None and lobby_state["players"] != sent_n:
                    sent_n = lobby_state["players"]; ws.send(json.dumps({"t": "players", "n": sent_n}))
                try:
                    msg = ws.recv()
                except socket.timeout:
                    if time.time() - last_ping < 30: continue
                    last_ping = time.time()
                    ws.send(b"", 9)                      # WebSocket-Protokoll-Ping: zählt bei Cloudflare nicht als Anfrage
                    if time.time() - last_stun > 120:    # Router-Zuordnung prüfen (kann sich ändern)
                        last_stun = time.time(); old = lobby_state["public"]; stun_send(); time.sleep(1.5)
                        if lobby_state["public"] and lobby_state["public"] != old:
                            ip, port = lobby_state["public"]
                            ws.send(json.dumps({"t": "host", "name": SERVER_NAME, "ip": ip, "port": port, "lan": lan,
                                                "ver": MOD_VER, "max": 4, "public": not ARGS.private}))
                    continue
                if msg == "pong": continue
                try: m = json.loads(msg)
                except ValueError: continue
                if m.get("t") == "room":
                    lobby_state["code"] = m.get("code"); lobby_state["status"] = "online"; lobby_write_status()
                    log(f"Lobby: Raum online - Code {m.get('code')} ({'nur per Code' if ARGS.private else 'öffentlich gelistet'})")
                    if ARGS.ranked:
                        ws.send(json.dumps({"t": "ranked", "rc": ARGS.ranked.strip().upper()}))
                elif m.get("t") == "ranked_ok":
                    lobby_state["ranked"] = m.get("rc"); lobby_write_status()
                    log(f"Ranked: verbunden mit Event {m.get('rc')} - Ergebnisse gehen an den Discord-Bot")
                elif m.get("t") == "join":
                    a = (str(m.get("ip")), int(m.get("port", 0)))
                    log(f"Lobby: {m.get('name') or 'Spieler'} tritt bei von {a[0]}:{a[1]} - öffne Verbindung")
                    punch(a)
                elif m.get("t") == "error":
                    log(f"Lobby: Fehler {m.get('error')}")
        except Exception as e:
            lobby_ws[0] = None; lobby_state["code"] = None; lobby_state["status"] = f"getrennt ({e})"; lobby_write_status()
            log(f"Lobby: {e} - neuer Versuch in {backoff} s")
            time.sleep(backoff); backoff = min(backoff * 2, 300)
# ---- Messfahrt: Fahrzeug-Blöcke (Data Sharing) mitschreiben, um ihr Format zu entschlüsseln ----
# Startet mit der ersten Marke von tools/ds_messfahrt.py und läuft 10 Minuten; Datei server_dslog.txt.
dslog = {"f": None, "until": 0.0, "last": {}}
def dslog_mark(data, addr):
    name = data[len(MARK_REQ):].decode("utf-8", "replace").strip()[:60]
    now = time.time()
    if not dslog["f"] or now > dslog["until"]:
        try:
            dslog["f"] = open(os.path.join(_HERE, "server_dslog.txt"), "a", encoding="utf-8", buffering=1)
            log("Messfahrt: zeichne Fahrzeugdaten auf -> server_dslog.txt")
        except OSError:
            dslog["f"] = None; return
    dslog["until"] = now + 600
    dslog["f"].write(f"{now:.3f} MARK {name}\n")
    log(f"Messfahrt: {name}")
    try: sock.sendto(b"CRRO-MARK!", addr)
    except OSError: pass
def dslog_block(c, d):
    f = dslog["f"]
    if not f or time.time() > dslog["until"] or len(d) < 6: return
    seq, n, rn = struct.unpack_from('<H', d, 2)[0], d[4], d[5]
    if not n: return
    bl = (len(d) - 6) // n if not rn else 20
    if bl <= 0 or bl > 40 or dslog["last"].get(c.aid) == seq: return
    dslog["last"][c.aid] = seq
    try: f.write(f"{time.time():.3f} a{c.aid} s{seq} r{d[1]} {bytes(d[6:6 + bl]).hex()}\n")
    except OSError: pass
def recv_dgram(data, addr):
    global sim_n
    if data[:len(PUNCH)] == PUNCH:          # Hole Punching: Gegenseite ist durch -> bestätigen
        try: sock.sendto(PUNCH, addr)
        except OSError: pass
        return
    if len(data) >= 20 and lobby_state["tid"] and data[8:20] == lobby_state["tid"]:
        r = stun_parse(data)
        if r: lobby_state["public"] = r
        return
    if data[:len(INFO_REQ)] == INFO_REQ: info_reply(addr); return      # Server-Suche: nicht durch den Lag-Simulator
    if data[:len(HIST_REQ)] == HIST_REQ: hist_reply(data, addr); return
    if data[:len(MARK_REQ)] == MARK_REQ: dslog_mark(data, addr); return
    if not SIM: on_datagram(data, addr); return
    if random.random() * 100 < ARGS.loss: return
    sim_n += 1; heapq.heappush(sim_q, (time.time() + sim_delay(addr), sim_n, 'in', bytes(data), addr))
def sim_run():
    now = time.time()
    while sim_q and sim_q[0][0] <= now:
        _, _, d, data, addr = heapq.heappop(sim_q)
        try:
            if d == 'out': sock.sendto(data, addr)
            else: on_datagram(data, addr)
        except OSError: pass
        except Exception as e: log(f"FEHLER (Simulation) bei Paket von {addr}: {e!r}")
clients = {}       # addr -> Client
rooms = {}         # id -> Room
next_cid, next_rid = 1, 1

def leave_room(c, why=""):
    r = c.room
    if not r: return
    if c.aid == 0:
        log(f"Raum {r.id} geschlossen (Host {c.name()} {why})")
        for aid, m in list(r.members.items()):
            if m is not c:
                m.send_rel(M_PEER_LEFT, bytes([0])); m.room = None; m.aid = None
        rooms.pop(r.id, None)
    else:
        log(f"{c.name()} verlässt Raum {r.id} (aid {c.aid}) {why}")
        r.members.pop(c.aid, None)
        for m in r.members.values(): m.send_rel(M_PEER_LEFT, bytes([c.aid]))
    c.room = None; c.aid = None

def handle(c, t, d, rseq=0):
    global next_rid
    if t == M_PING:
        if len(d) >= 5: c.rtt = d[4] / 60.0      # in Spiel-Frames/60 (so erwartet der Client den Wert zurück)
        if len(d) >= 16:   # Zustand des Clients (ab R13): D, Warte-Frames, Uhr-Halte, Takt, D-Wachstum
            ratio = max(d[14], 1) * 4          # Zähler-Takte je Spiel-Frame x256
            c.diag = {"D": d[5], "wait": struct.unpack_from('<I', d, 6)[0], "hold": struct.unpack_from('<I', d, 10)[0],
                      "fps": round(60 * 256 / ratio), "grow": d[15], "dma": d[16] if len(d) >= 17 else None,
                      "irq": struct.unpack_from('<H', d, 17)[0] if len(d) >= 20 else None, "sys": d[19] * 64 if len(d) >= 20 else None}
            c.rtt_ms = d[4] * 1000.0 * ratio / (60 * 256)
        c.send_unrel(M_PONG, d)
    elif t in (M_HOST_OPEN, M_HOST_UPDATE):
        if t == M_HOST_OPEN or not c.room or c.aid != 0:
            leave_room(c, "(neuer Raum)")
            r = Room(next_rid, c); next_rid += 1
            rooms[r.id] = r; c.room = r; c.aid = 0
            r.update(d)
            log(f"{c.name()} hostet Raum {r.id} (GGID {r.ggid:#x}, TGID {r.tgid:#x}, max {r.maxent + 1} Spieler)")
        else:
            c.room.update(d)
    elif t == M_HOST_CLOSE:
        leave_room(c, "(beendet)")
    elif t == M_LIST_REQ:
        out = bytearray([0])
        for r in list(rooms.values())[:4]:
            if r is c.room: continue
            out[0] += 1
            out += struct.pack('<H6sIHBBBBHH2x', r.id, r.host.mac, r.ggid, r.tgid, r.attr, len(r.ug), r.chan,
                               len(r.members), r.pmax, r.cmax) + r.ug
        c.send_rel(M_LIST, out)
    elif t == M_JOIN_REQ:
        rid = struct.unpack_from('<H', d)[0]; ssid = bytes(d[2:26])
        r = rooms.get(rid)
        if not r: res = 3
        elif not r.entry: res = 2
        elif len(r.members) > r.maxent: res = 1
        else: res = 0
        if res:
            log(f"{c.name()} -> Raum {rid}: abgelehnt ({['', 'voll', 'geschlossen', 'nicht gefunden'][res]})")
            c.send_rel(M_JOIN_RES, bytes([res, 0]) + b'\0' * 6); return
        leave_room(c)
        aid = next(a for a in (1, 2, 3) if a not in r.members)
        r.members[aid] = c; c.room = r; c.aid = aid
        log(f"{c.name()} tritt Raum {rid} bei (aid {aid})")
        c.send_rel(M_JOIN_RES, bytes([0, aid]) + r.host.mac)
        r.host.send_rel(M_PEER_JOIN, bytes([aid]) + c.mac + ssid)
        # Clients kennen sich gegenseitig (für Data Sharing, wie beim echten WM)
        for oaid, m in r.members.items():
            if oaid in (0, aid): continue
            m.send_rel(M_PEER_JOIN, bytes([aid]) + c.mac + bytes(24))
            c.send_rel(M_PEER_JOIN, bytes([oaid]) + m.mac + bytes(24))
    elif t == M_LEAVE:
        leave_room(c, "(beendet)")
    elif t == M_PORT:
        r = c.room
        if not r or len(d) < 6: return
        c.stats['port_in'] += 1
        port, _, dest = d[0], d[1], struct.unpack_from('<H', d, 2)[0]
        portlog(c, port, dest, d[6:])
        if (port & 15) == 12: learn_name(d[6:])
        elif (port & 15) == 13:
            d = bytes(d[:6]) + learn_result(r, d[6:])
            if c.aid == 0: learn_selection(r, d[6:])
        fwd = bytes([port, c.aid]) + bytes(d[2:4]) + bytes([min(255, int(c.rtt * 60 + 0.5)), 0]) + bytes(d[6:])   # Byte 4 = Ping des Absenders (Frames)
        for aid, m in r.members.items():
            if m is not c and (dest >> aid) & 1: m.send_rel(M_PORT, fwd)
    elif t == M_PORT_U:
        r = c.room
        if not r or len(d) < 6: return
        c.stats['port_in'] += 1
        dest = struct.unpack_from('<H', d, 2)[0]
        fwd = bytes([d[0], c.aid]) + bytes(d[2:4]) + bytes([min(255, int(c.rtt * 60 + 0.5)), 0]) + bytes(d[6:])
        for aid, m in r.members.items():
            if m is not c and (dest >> aid) & 1: m.send_unrel(M_PORT_U, fwd, rseq)
    elif t == M_DS:
        r = c.room
        if not r: return
        c.stats['ds_in'] += 1
        if len(d) > 1: c.rtt = d[1] / 60.0
        now = time.time()
        if not r.race:
            r.race = {"start": now, "last": now, "macs": [], "res": {}, "laps": {},
                      "track": r.sel[0] if r.sel else None, "nlaps": r.sel[1] if r.sel else None,
                      "variant": r.sel[2] if r.sel else None}
            if PORTF: PORTF.write(f"{now:.3f} r{r.id} RACE START\n")
            log(f"Raum {r.id}: Rennen startet auf STRECKE {r.sel[0] if r.sel else '?'}")
        r.race["last"] = now
        if c.mac not in r.race["macs"]: r.race["macs"].append(c.mac)
        dslog_block(c, d)
        fwd = bytes([c.aid]) + bytes(d[1:])
        for m in r.members.values():
            if m is not c: m.send_unrel(M_DS, fwd)
            flush(m)   # Renndaten sofort weitergeben

def flush(c, force=False):
    now = time.time()
    sack = 0
    for seq in c.ooo:
        k = (seq - c.rx_expect - 1) & 0xFFFF
        if k < 16: sack |= 1 << k
    out = bytearray(b'CR' + bytes([PROTO_VER, 0]) + struct.pack('<HHH', c.id, (c.rx_expect - 1) & 0xFFFF, sack))
    payload = False
    while c.unrel and len(out) + 6 + len(c.unrel[0][1]) <= DGRAM_MAX:
        t, d, sq = c.unrel.pop(0); out += struct.pack('<BBHH', t, 0, sq, len(d)) + d; payload = True
    rto = max(RESEND_MIN, c.rtt * 1.5 + 0.07)
    for seq in sorted(c.unacked, key=lambda s: (s - c.tx_seq) & 0xFFFF):
        t, d, last, sacked = c.unacked[seq]
        if sacked or (last and now - last < rto): continue
        if len(out) + 6 + len(d) > DGRAM_MAX: break
        out += struct.pack('<BBHH', t, 1, seq, len(d)) + d
        c.unacked[seq][2] = now; payload = True
    if payload or c.need_ack or force:
        send_dgram(out, c.addr); c.need_ack = False

def reset_session(c):
    leave_room(c, "(neue Sitzung)")
    c.tx_seq, c.rx_expect = 1, 1
    c.unacked.clear(); c.unrel.clear(); c.ooo.clear(); c.need_ack = False

def on_datagram(data, addr):
    global next_cid
    if len(data) < HDR or data[:2] != b'CR' or data[2] != PROTO_VER: return
    hdr_id = struct.unpack_from('<H', data, 4)[0]
    c = clients.get(addr)
    hello = None
    o = HDR
    while o + 6 <= len(data):
        t, rel, seq, l = struct.unpack_from('<BBHH', data, o)
        if t == M_HELLO and l >= 6: hello = bytes(data[o + 6:o + 6 + l])
        o += 6 + l
    if c is None and hdr_id:
        # bekannte ID von neuer Adresse (z.B. NAT-Port gewechselt) -> umziehen
        old = next((x for x in clients.values() if x.id == hdr_id), None)
        if old:
            log(f"{old.name()} Adresse geändert: {old.addr[0]}:{old.addr[1]} -> {addr[0]}:{addr[1]}")
            clients.pop(old.addr, None); old.addr = addr; clients[addr] = old; c = old
    if c is None:
        if hello is None:
            if hdr_id:   # Server kennt die ID nicht (Neustart) -> DS soll sich neu anmelden
                send_dgram(b'CR' + bytes([PROTO_VER, 0]) + struct.pack('<HHH', 0, 0, 0) + struct.pack('<BBHHH', M_RESET, 0, 0, 2, hdr_id), addr)
            return
        c = Client(next_cid, addr, hello[:6]); next_cid += 1
        clients[addr] = c
        log(f"Neuer Spieler {c.name()} von {addr[0]}:{addr[1]}")
    if hello is not None:
        nonce = struct.unpack_from('<H', hello, 8)[0] if len(hello) >= 10 else 0
        if c.nonce is not None and nonce != c.nonce:
            log(f"{c.name()} meldet sich neu an (Verbindung war unterbrochen)")
            reset_session(c)
        c.nonce = nonce
    c.last = time.time()
    ack, sack = struct.unpack_from('<HH', data, 6)
    if not c.unacked: c.ack_progress = time.time()
    for seq in list(c.unacked):
        dd = (seq - ack) & 0xFFFF
        if dd == 0 or dd & 0x8000: c.unacked.pop(seq); c.ack_progress = time.time()
        elif 2 <= dd < 18 and (sack >> (dd - 2)) & 1: c.unacked[seq][3] = True
    o = HDR
    while o + 6 <= len(data):
        t, rel, seq, l = struct.unpack_from('<BBHH', data, o)
        d = data[o + 6:o + 6 + l]
        if len(d) < l: break
        if t == M_HELLO:
            c.send_unrel(M_WELCOME, struct.pack('<H', c.id))
        elif rel:
            c.need_ack = True
            dd = (seq - c.rx_expect) & 0xFFFF
            if dd == 0:
                c.rx_expect = (c.rx_expect + 1) & 0xFFFF or 1
                handle(c, t, d)
                while c.rx_expect in c.ooo:          # zwischengespeicherte Nachfolger
                    t2, d2 = c.ooo.pop(c.rx_expect)
                    c.rx_expect = (c.rx_expect + 1) & 0xFFFF or 1
                    handle(c, t2, d2)
            elif dd < 0x8000 and dd <= 16:
                c.ooo.setdefault(seq, (t, bytes(d)))
        else:
            handle(c, t, d, seq)
        o += 6 + l
    flush(c)

_tty = False
try: _tty = sys.stdin is not None and sys.stdin.isatty()
except (OSError, ValueError): pass
log(f"Cars Race-O-Rama Online Server lauscht auf UDP-Port {PORT}" + ("  (Strg+C beendet)" if _tty else ""))
log(time.strftime("Sitzung gestartet %d.%m.%Y") + f", Log-Datei: {LOGPATH}")
log(f"Servername: {SERVER_NAME}  (Mod {MOD_VER})")
def tailscale_exe():
    for c in (shutil.which("tailscale"), r"C:\Program Files\Tailscale\tailscale.exe", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"):
        if c and os.path.exists(c): return c
    return None
try:
    _ts = tailscale_exe()
    _ip = subprocess.run([_ts, "ip", "-4"], capture_output=True, text=True, timeout=5).stdout.split() if _ts else []
    if _ip: log(f"Tailscale-IP dieses PCs: {_ip[0]}  -> diese IP den Mitspielern geben (oder sie nutzen Server_suchen.bat)")
    else: log("Tailscale nicht gefunden/nicht angemeldet - nur lokale Spieler bzw. Portfreigabe möglich")
except Exception:
    log("Tailscale-Abfrage fehlgeschlagen")
if SIM: log(f"SIMULATION aktiv: +{ARGS.lag:.0f} ms Ping, +-{ARGS.jitter:.0f} ms Schwankung, {ARGS.loss:.1f} % Verlust je Richtung"
            + (f", {ARGS.spike:.0f} WLAN-Aussetzer/min je Spieler" if ARGS.spike else ""))
if ARGS.ranked and not ARGS.lobby:
    log("Ranked-Code braucht --lobby (Online-Raum) - wird ignoriert"); ARGS.ranked = None
if ARGS.lobby:
    lobby_write_status()
    threading.Thread(target=lobby_thread, daemon=True, name="lobby").start()
last_status = time.time()
last_players = 0
while True:
    r, _, _ = select.select([sock], [], [], 0.002)
    if r:
        try:
            data, addr = sock.recvfrom(2048)
            recv_dgram(data, addr)
        except ConnectionResetError:
            pass
        except Exception as e:      # ein kaputtes Paket darf nie den ganzen Server lahmlegen
            import traceback
            log(f"FEHLER bei Paket: {e!r}")
            if LOGF:
                try: LOGF.write(traceback.format_exc())
                except OSError: pass
    sim_run()
    now = time.time()
    race_tick(now)
    for addr, c in list(clients.items()):
        if now - c.last > TIMEOUT:
            leave_room(c, "(Zeitüberschreitung)"); clients.pop(addr); log(f"{c.name()} getrennt (Zeitüberschreitung)")
            continue
        if c.unacked and now - c.ack_progress > STUCK_AFTER:
            # Wächter: Spieler sendet noch, bestätigt aber seit langem nichts mehr -> seine Verbindung hängt.
            # Neu anmelden lassen statt alle bis zu einem Server-Neustart festhängen zu lassen.
            log(f"{c.name()} WÄCHTER: seit {now - c.ack_progress:.0f} s keine Bestätigung ({len(c.unacked)} offen) - Verbindung wird zurückgesetzt")
            leave_room(c, "(Verbindung hing)"); clients.pop(addr)
            send_dgram(b'CR' + bytes([PROTO_VER, 0]) + struct.pack('<HHH', 0, 0, 0) + struct.pack('<BBHHH', M_RESET, 0, 0, 2, c.id), addr)
            continue
        flush(c)
    while ranked_due and ranked_due[0][0] <= now:
        _, e = ranked_due.pop(0)
        lobby_state.setdefault("out", []).append(json.dumps(ranked_payload(e)))
        log(f"Ranked: Rennergebnis an den Bot ({len(e['players'])} Fahrer)")
    if ARGS.lobby:
        n_pl = len(clients)
        if n_pl != last_players: last_players = n_pl; lobby_players(n_pl)
    if now - last_status > 30 and rooms:
        last_status = now
        for r in rooms.values():
            log(f"Raum {r.id}: " + ", ".join(f"aid{a}={m.name()} Ping {(m.rtt_ms if m.rtt_ms is not None else m.rtt * 1000):.0f} ms DS {m.stats['ds_in']} Port {m.stats['port_in']}"
                + (f" offen {len(m.unacked)}/{now - m.ack_progress:.0f}s" if m.unacked else "")
                + (f" [D {m.diag['D']} wart {m.diag['wait']} halt {m.diag['hold']} {m.diag['fps']}fps +D{m.diag['grow']}" + (f" DMA{m.diag['dma']}" if m.diag.get('dma') is not None else "") + (f" Stack frei IRQ {m.diag['irq']} B / Haupt {m.diag['sys']} B" if m.diag.get('irq') is not None else "") + "]" if m.diag else "") for a, m in r.members.items()))
