"""
Online-Lobby ohne VPN: Raumliste und UDP Hole Punching über den Lobby-Worker (lobby-worker/).

Client-Seite: melonDS spricht mit einem lokalen Weiterleiter (127.0.0.1:RELAY_PORT). Der Weiterleiter hat
einen eigenen UDP-Socket nach draußen, ermittelt dessen öffentliche Adresse per STUN, meldet sich bei der
Lobby an und "durchbohrt" zusammen mit dem Host beide Router. Danach leitet er nur noch Pakete weiter.
"""
import json
import os
import random
import socket
import struct
import threading
import time
import urllib.request

STUN_SERVERS = [("stun.cloudflare.com", 3478), ("stun.l.google.com", 19302), ("stun1.l.google.com", 19302)]
PUNCH = b"RORM-PUNCH"          # beide Seiten schicken das, bis die Gegenseite antwortet
RELAY_PORT = 27016
MOD_VER = "R15"                # muss zu MOD_VER in server/server.py passen (Lobby zeigt nur gleiche Versionen)
LOBBY_DEFAULT = "https://rorm-lobby.jumboschreinerisduenn.workers.dev"   # Lobby-Worker (lobby-worker/), überschreibbar per lobby_url in user/launcher.json
MAGIC = 0x2112A442
if os.environ.get("RORM_STUN"):    # nur für Tests
    STUN_SERVERS = [(os.environ["RORM_STUN"].split(":")[0], int(os.environ["RORM_STUN"].split(":")[1]))]


# ---------------- STUN ----------------
def stun_request():
    tid = os.urandom(12)
    return struct.pack(">HHI", 0x0001, 0, MAGIC) + tid, tid


def stun_parse(data, tid=None):
    """XOR-MAPPED-ADDRESS (oder MAPPED-ADDRESS) aus einer STUN-Antwort -> (ip, port) oder None."""
    if len(data) < 20:
        return None
    typ, ln, magic = struct.unpack_from(">HHI", data, 0)
    if typ != 0x0101 or magic != MAGIC or (tid and data[8:20] != tid):
        return None
    o, end, mapped = 20, min(len(data), 20 + ln), None
    while o + 4 <= end:
        at, al = struct.unpack_from(">HH", data, o)
        v = data[o + 4:o + 4 + al]
        if at in (0x0020, 0x8020) and len(v) >= 8 and v[1] == 1:
            port = struct.unpack_from(">H", v, 2)[0] ^ (MAGIC >> 16)
            ip = socket.inet_ntoa(struct.pack(">I", struct.unpack_from(">I", v, 4)[0] ^ MAGIC))
            return ip, port
        if at == 0x0001 and len(v) >= 8 and v[1] == 1:
            mapped = (socket.inet_ntoa(v[4:8]), struct.unpack_from(">H", v, 2)[0])
        o += 4 + ((al + 3) & ~3)
    return mapped


def is_stun(data):
    return len(data) >= 20 and data[0] in (0x01,) and struct.unpack_from(">I", data, 4)[0] == MAGIC


def stun_discover(sock, timeout=2.5):
    """Öffentliche Adresse dieses Sockets. Der Socket muss gebunden sein; blockiert bis timeout."""
    old = sock.gettimeout()
    sock.settimeout(0.4)
    try:
        end = time.time() + timeout
        while time.time() < end:
            for host, port in STUN_SERVERS:
                req, tid = stun_request()
                try:
                    sock.sendto(req, (socket.gethostbyname(host), port))
                except OSError:
                    continue
                t0 = time.time()
                while time.time() - t0 < 0.4:
                    try:
                        data, _ = sock.recvfrom(2048)
                    except (socket.timeout, OSError):
                        break
                    r = stun_parse(data, tid)
                    if r:
                        return r
        return None
    finally:
        sock.settimeout(old)


def local_ip():
    """Adresse dieses PCs im eigenen Netz (für Spieler hinter demselben Router)."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("1.1.1.1", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


# ---------------- Lobby (HTTP) ----------------
def ssl_context():
    """TLS-Kontext: Zertifikate des Systems UND die mitgelieferte certifi-Liste.
    - Mac-App: das gepackte Python findet die System-Zertifikate gar nicht.
    - Windows: Python liest nur, was schon im Zertifikatspeicher liegt; Windows lädt fehlende Stammzertifikate aber
      erst bei Bedarf nach (Browser lösen das aus, Python nicht) -> "certificate verify failed" auf manchen PCs.
    Die System-Zertifikate bleiben dabei, damit z. B. Firmen-Proxys/Virenscanner mit eigenem Zertifikat weiter gehen."""
    import ssl
    ctx = ssl.create_default_context()
    try:
        import certifi
        ctx.load_verify_locations(cafile=certifi.where())
    except Exception:
        pass
    return ctx


def _http(url, data=None, timeout=6):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 headers={"content-type": "application/json", "user-agent": "RORM-Online"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ssl_context() if url.startswith("https") else None) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode())
        except Exception:
            return {"error": f"HTTP {e.code}"}


def rooms(lobby, ver):
    """Öffentliche Räume (eine Anfrage). -> list oder wirft OSError"""
    return _http(lobby.rstrip("/") + "/rooms?ver=" + urllib.request.quote(ver)).get("rooms", [])


def link(lobby, code, mac, name):
    """Ranked: Launcher (MAC = Online-ID) mit dem Discord-Konto verknüpfen. Code kommt per /link vom Bot.
    -> {"ok": True, "user": "<Discord-Name>"} oder {"ok": False, "error": ...}"""
    return _http(lobby.rstrip("/") + "/link", {"code": code, "mac": mac, "name": name}, timeout=12)


# ---------------- Client-Weiterleiter ----------------
class ClientRelay:
    """melonDS <-> 127.0.0.1:RELAY_PORT <-> (durchbohrt) <-> Host-Server."""

    def __init__(self, log=print):
        self.log = log
        self.local = None
        self.out = None
        self.peer = None
        self.ds_addr = None
        self.side_addr = None
        self.running = False
        self.connected = False

    def join(self, lobby, code, ver, name="", timeout=8.0):
        """Raum beitreten. -> (ok, fehlertext). Bei Erfolg läuft der Weiterleiter im Hintergrund."""
        self.stop()
        self.out = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.out.bind(("0.0.0.0", 0))
        pub = stun_discover(self.out)
        if not pub:
            return False, "stun"
        r = _http(lobby.rstrip("/") + "/join", {"code": str(code), "ip": pub[0], "port": pub[1], "ver": ver, "name": name})
        if r.get("error"):
            return False, r["error"]
        targets = [(r["ip"], int(r["port"]))]
        if r.get("lan"):
            targets.append((r["lan"], int(r.get("lport") or 27015)))          # gleicher Router (Router ohne "Hairpinning")
        self.out.settimeout(0.2)
        end = time.time() + timeout
        while time.time() < end and not self.peer:
            for t in targets:
                try:
                    self.out.sendto(PUNCH, t)
                except OSError:
                    pass
            t0 = time.time()
            while time.time() - t0 < 0.2:
                try:
                    data, addr = self.out.recvfrom(4096)
                except (socket.timeout, OSError):
                    break
                if data.startswith(PUNCH) and addr in targets:
                    self.peer = addr
                    break
        if not self.peer:
            self.out.close()
            return False, "punch"
        for _ in range(3):
            self.out.sendto(PUNCH, self.peer)              # Gegenseite bestätigen
        self.local = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.local.bind(("127.0.0.1", RELAY_PORT))
        self.running = True
        threading.Thread(target=self._run, daemon=True, name="relay").start()
        self.log(f"Lobby: verbunden mit {self.peer[0]}:{self.peer[1]} (Raum {code})")
        return True, None

    def _run(self):
        import select
        last_keep = time.time()
        while self.running:
            try:
                rd, _, _ = select.select([self.local, self.out], [], [], 1.0)
            except (OSError, ValueError) as e:
                if self.running:
                    self.log(f"Lobby: Weiterleiter beendet ({e!r}) - wird beim nächsten Spielstart neu verbunden")
                    self.running = False
                break
            for s in rd:
                try:
                    data, addr = s.recvfrom(4096)
                except OSError:
                    continue
                if s is self.local:
                    # Abfragen (Server-Info, Verlauf, Messfahrt-Marken) kommen von anderen Absendern als melonDS:
                    # deren Antworten getrennt zurückgeben, sonst gehen kurzzeitig Spielpakete an den Falschen
                    if data.startswith(b"CRRO-"): self.side_addr = addr
                    else: self.ds_addr = addr
                    try:
                        self.out.sendto(data, self.peer)
                    except OSError:
                        pass
                elif addr == self.peer and not data.startswith(PUNCH):
                    self.connected = True
                    dst = self.side_addr if data.startswith(b"CRRO-") else self.ds_addr
                    if dst:
                        try:
                            self.local.sendto(data, dst)
                        except OSError:
                            pass
            if time.time() - last_keep > 15:            # Router-Lücke offen halten, auch ohne Spiel
                last_keep = time.time()
                try:
                    self.out.sendto(PUNCH, self.peer)
                except OSError:
                    pass

    def stop(self):
        self.running = False
        for s in (self.local, self.out):
            try:
                if s:
                    s.close()
            except OSError:
                pass
        self.local = self.out = self.peer = None
        self.connected = False
