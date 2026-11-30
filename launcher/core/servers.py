"""Server finden (Tailnet + dieser PC) und eigenen Server in einem Konsolenfenster starten."""
import json, os, socket, subprocess, sys, time
from . import paths
from .server_suche import search as _search, tailscale_exe, local_ifaces, INFO_REQ, INFO_RES

HIST_REQ, HIST_RES = b"CRRO-HIST?", b"CRRO-HIST!"

_host = None


def search(extra=()):
    res, devs = _search(27015, list(extra))
    return {"tailscale": devs is not None, "servers": res}


def probe(address, port, timeout=1.2):
    """Fragt einen Server nach seinem Fußabdruck. -> Info-dict (mit ping_ms) oder None, wenn er nicht antwortet."""
    try:
        ip = socket.gethostbyname(address.strip())
    except OSError:
        return None
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(0.3)
    try:
        t0 = time.time()
        end = t0 + timeout
        while time.time() < end:
            try:
                s.sendto(INFO_REQ, (ip, int(port)))
                data, _ = s.recvfrom(4096)
            except (socket.timeout, OSError):
                continue        # Windows meldet "Port nicht erreichbar" als OSError -> nochmal versuchen
            if data.startswith(INFO_RES):
                try:
                    info = json.loads(data[len(INFO_RES):].decode("utf-8"))
                except ValueError:
                    return None
                info["ping_ms"] = int((time.time() - t0) * 1000)
                return info
        return None
    finally:
        s.close()


def fetch_history(address, port, mac, name="", timeout=1.0):
    """Rennen dieses Spielers (MAC) vom Server holen -> Liste oder None (Server alt/nicht erreichbar)."""
    try:
        ip = socket.gethostbyname(address.strip())
    except OSError:
        return None
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(0.3)
    try:
        end = time.time() + timeout
        while time.time() < end:
            try:
                s.sendto(HIST_REQ + (mac.upper() + "|" + (name or "")).encode("utf-8"), (ip, int(port)))
                data, _ = s.recvfrom(65535)
            except (socket.timeout, OSError):
                continue
            if data.startswith(HIST_RES):
                try:
                    return json.loads(data[len(HIST_RES):].decode("utf-8")).get("races") or []
                except ValueError:
                    return None
        return None
    finally:
        s.close()


def host_running():
    return _host is not None and _host.poll() is None


def _server_dir():
    if paths.MAC and paths.FROZEN:
        return paths.SERVER_LOG_DIR
    return os.path.dirname(paths.SERVER_EXE if os.path.exists(paths.SERVER_EXE) else paths.SERVER_PY)


def lobby_status():
    """Stand des eigenen Servers bei der Online-Lobby (schreibt der Server nach lobby_status.json)."""
    if not host_running() or not _host_lobby:
        return None
    try:
        with open(os.path.join(_server_dir(), "lobby_status.json"), encoding="utf-8") as f:
            st = json.load(f)
        return st if st.get("time", 0) >= _host_started - 1 else {"status": "verbinde"}
    except (OSError, ValueError):
        return {"status": "verbinde"}


_host_lobby = False
_host_started = 0.0


def console(offset=0):
    """Neue Zeilen der Server-Konsole (server_console.txt, ohne IPs) ab Byte offset -> (text, neuer offset)."""
    p = os.path.join(_server_dir(), "server_console.txt")
    try:
        if os.path.getmtime(p) < _host_started - 1:
            return "", 0
        with open(p, "rb") as f:
            f.seek(0, 2); end = f.tell()
            if offset > end:
                offset = 0                                   # neue Sitzung (Datei neu angelegt)
            if end - offset > 200000:
                offset = end - 200000
            f.seek(offset)
            data = f.read(end - offset)
        return data.decode("utf-8", "replace"), end
    except OSError:
        return "", offset


def start_error():
    """Letzte Meldung, falls der Server gleich beim Start beendet wurde (Konsole bzw. Python-Fehler)."""
    d = _server_dir()
    for fn in ("server_error.txt", "server_console.txt"):
        try:
            lines = [l.strip() for l in open(os.path.join(d, fn), encoding="utf-8", errors="replace") if l.strip()]
        except OSError:
            continue
        if lines:
            return lines[-1][-300:]
    return ""


def open_console_window():
    """Server-Konsole zusätzlich in einem eigenen Fenster mitlaufen lassen (liest nur die Datei mit)."""
    p = os.path.join(_server_dir(), "server_console.txt")
    if sys.platform == "win32":
        pq = p.replace("'", "''")
        ps = (f"$Host.UI.RawUI.WindowTitle = 'Race-O-Rama Online Server'; "
              f"Get-Content -LiteralPath '{pq}' -Wait -Tail 300 -Encoding UTF8")
        global _viewer
        _kill_tree(_viewer)
        _viewer = subprocess.Popen(["powershell", "-NoProfile", "-NoExit", "-Command", ps], creationflags=0x00000010)
    elif sys.platform == "darwin":
        q = p.replace("\\", "\\\\").replace('"', '\\"')
        subprocess.Popen(["osascript", "-e", f'tell application "Terminal" to do script "tail -n 300 -f \\"{q}\\""',
                          "-e", 'tell application "Terminal" to activate'])
    else:
        for term in (["x-terminal-emulator", "-e"], ["gnome-terminal", "--"], ["xterm", "-e"]):
            if shutil.which(term[0]):
                subprocess.Popen(term + ["tail", "-n", "300", "-f", p]); break
    return True


def start_host(name, lobby=None, private=False, ranked=None):
    """Startet den Server im Hintergrund (ohne eigenes Fenster) - die Konsole zeigt der Launcher.
    lobby: URL der Online-Lobby -> Raum wird ohne VPN über Raumcode/Liste angeboten."""
    global _host, _host_lobby, _host_started
    if host_running():
        return _host.pid
    args = ["--name", name] if name else []
    _host_lobby, _host_started = bool(lobby), time.time()
    if lobby:
        args += ["--lobby", lobby] + (["--private"] if private else [])
        if ranked:
            args += ["--ranked", ranked]
    if paths.MAC and paths.FROZEN:
        # macOS: der Launcher startet sich selbst als Server (im Hintergrund, Log in Application Support/server)
        cmd = [sys.executable, "--server"] + args + ["--logdir", paths.SERVER_LOG_DIR]
        _host = subprocess.Popen(cmd, cwd=paths.BASE, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return _host.pid
    if os.path.exists(paths.SERVER_EXE):
        cmd, cwd = [paths.SERVER_EXE] + args, os.path.dirname(paths.SERVER_EXE)
    else:
        cmd, cwd = [sys.executable, paths.SERVER_PY] + args, os.path.dirname(paths.SERVER_PY)
    flags = 0x08000000 if sys.platform == "win32" else 0     # CREATE_NO_WINDOW
    # Fehlerausgabe in eine Datei: ohne Fenster wäre ein Absturz beim Start sonst unsichtbar
    try:
        err = open(os.path.join(cwd, "server_error.txt"), "w", encoding="utf-8")
    except OSError:
        err = subprocess.DEVNULL
    _host = subprocess.Popen(cmd, cwd=cwd, creationflags=flags, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=err)
    return _host.pid


def _kill_tree(proc):
    """Prozess samt Kindern beenden. Unter Windows startet z. B. das python.exe einer venv den eigentlichen
    Interpreter als KINDprozess - terminate() allein ließ den Server dann unsichtbar weiterlaufen."""
    if not proc or proc.poll() is not None:
        return
    if sys.platform == "win32":
        try:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=10,
                           creationflags=0x08000000)
        except Exception:
            pass
    try:
        proc.terminate(); proc.wait(3)
    except Exception:
        try: proc.kill()
        except Exception: pass


_viewer = None      # separates Konsolenfenster (liest nur mit)


def stop_host():
    global _host, _viewer
    _kill_tree(_host)
    _kill_tree(_viewer)
    _host = _viewer = None


def tailscale_ip():
    exe = tailscale_exe()
    if not exe:
        return None
    try:
        flags = 0x08000000 if sys.platform == "win32" else 0
        out = subprocess.run([exe, "ip", "-4"], capture_output=True, text=True, timeout=5, creationflags=flags).stdout.split()
        return out[0] if out else None
    except Exception:
        return None
