"""Updater: neue Version von GitHub-Releases holen und den Launcher-Ordner austauschen.

Ablauf (Windows, fertiges Paket):
  1. check()    GitHub-API "releases/latest" -> neuere Version als VERSION? (Patch Notes = Release-Text)
  2. download() Zip nach user/update/ laden (Größe + SHA-256 aus der API prüfen) und entpacken
  3. install()  kleines cmd-Skript starten (robocopy) und den Launcher beenden. Das Skript wartet, bis der
                Launcher zu ist, kopiert die neuen Programmdateien über die alten (user/ bleibt
                unangetastet, ebenso melonDS.toml und die Server-Logs) und startet den Launcher neu.
Gleicher Ordner -> Windows-Firewall-Freigaben und Verknüpfungen bleiben gültig.

macOS und Entwicklungsmodus: nur Hinweis + Link zur Release-Seite (kein automatischer Austausch).
"""
import hashlib, json, os, re, shutil, subprocess, sys, threading, time, urllib.request, zipfile
from . import paths

REPO = "BlwLeon/Cars-ROR-Online"
API = f"https://api.github.com/repos/{REPO}/releases/latest"
RELEASES = f"https://github.com/{REPO}/releases"
UPD_DIR = os.path.join(paths.USER_DIR, "update")
LOG = os.path.join(UPD_DIR, "update_log.txt")
CAN_INSTALL = paths.FROZEN and sys.platform == "win32"


def parse_ver(v):
    """'v1.0.0-beta7' -> (1, 0, 0, 1, 7); 'rc' > 'beta' > 'alpha', ohne Zusatz = fertige Version (am höchsten)."""
    m = re.match(r"^v?(\d+)\.(\d+)\.(\d+)(?:-([a-z]+)\.?(\d*))?", str(v).strip().lower())
    if not m:
        return None
    a, b, c, tag, n = m.groups()
    stage = {"alpha": 0, "beta": 1, "rc": 2}.get(tag, -1) if tag else 3
    if stage < 0:
        return None                       # unbekannter Zusatz (z. B. Testbuilds) -> nie als Update anbieten
    return (int(a), int(b), int(c), stage, int(n or 0))


def newer(remote, local):
    r, l = parse_ver(remote), parse_ver(local)
    return bool(r and l and r > l)


def _open(url, timeout=10):
    from .nat import ssl_context
    req = urllib.request.Request(url, headers={"User-Agent": "RORM-Online-Launcher", "Accept": "application/vnd.github+json"})
    return urllib.request.urlopen(req, timeout=timeout, context=ssl_context())


def _log(msg):
    try:
        os.makedirs(UPD_DIR, exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + msg + "\n")
    except OSError:
        pass


def _asset(rel):
    want = "-windows.zip" if sys.platform == "win32" else "-macos.dmg" if sys.platform == "darwin" else None
    for a in rel.get("assets") or []:
        if want and a.get("name", "").lower().endswith(want):
            return a
    return None


def check(local_version):
    """-> {"update": bool, "version", "notes", "url", "size", "can_install"} oder {"error": text}"""
    try:
        with _open(API) as r:
            rel = json.load(r)
    except Exception as e:
        return {"error": str(e)}
    tag = rel.get("tag_name") or ""
    if rel.get("draft") or rel.get("prerelease") or not newer(tag, local_version):
        return {"update": False, "version": tag.lstrip("v"), "current": local_version}
    a = _asset(rel)
    return {"update": True, "version": tag.lstrip("v"), "current": local_version, "notes": rel.get("body") or "",
            "page": rel.get("html_url") or RELEASES, "url": a and a.get("browser_download_url"),
            "size": a and a.get("size"), "digest": a and a.get("digest"),
            "can_install": bool(CAN_INSTALL and a)}


class Job:
    """Download + Entpacken im Hintergrund; der Fortschritt wird von der Oberfläche abgefragt."""
    def __init__(self):
        self.state, self.done, self.total, self.error, self.new_dir = "idle", 0, 0, "", None
        self._t = None

    def progress(self):
        return {"state": self.state, "done": self.done, "total": self.total, "error": self.error}

    def start(self, info):
        if self._t and self._t.is_alive():
            return
        self.state, self.done, self.total, self.error = "download", 0, int(info.get("size") or 0), ""
        self._t = threading.Thread(target=self._run, args=(info,), daemon=True)
        self._t.start()

    def _run(self, info):
        try:
            self.new_dir = download(info, self)
            self.state = "ready"
        except Exception as e:
            _log(f"Download fehlgeschlagen: {e!r}")
            self.state, self.error = "error", str(e)


def download(info, job=None):
    url, size = info["url"], int(info.get("size") or 0)
    if not url or not url.startswith("https://github.com/"):
        raise ValueError("unerwartete Download-Adresse")
    shutil.rmtree(UPD_DIR, ignore_errors=True)
    os.makedirs(UPD_DIR, exist_ok=True)
    zpath = os.path.join(UPD_DIR, "update.zip")
    h = hashlib.sha256()
    _log(f"Lade {info.get('version')} von {url}")
    with _open(url, timeout=30) as r, open(zpath, "wb") as f:
        while True:
            chunk = r.read(256 * 1024)
            if not chunk:
                break
            f.write(chunk); h.update(chunk)
            if job:
                job.done += len(chunk)
    got = os.path.getsize(zpath)
    if size and got != size:
        raise ValueError(f"Download unvollständig ({got} von {size} Bytes)")
    dg = str(info.get("digest") or "")
    if dg.startswith("sha256:") and dg[7:].lower() != h.hexdigest():
        raise ValueError("Prüfsumme stimmt nicht – Download beschädigt")
    if job:
        job.state = "unpack"
    out = os.path.join(UPD_DIR, "new")
    with zipfile.ZipFile(zpath) as z:
        for n in z.namelist():                  # keine Pfade außerhalb des Zielordners
            p = os.path.normpath(os.path.join(out, n))
            if not p.startswith(os.path.normpath(out) + os.sep) and p != os.path.normpath(out):
                raise ValueError("ungültige Zip")
        z.extractall(out)
    os.remove(zpath)
    # Zip enthält den Ordner RORM-Online/ -> den Ordner mit der Exe suchen
    for root, _dirs, files in os.walk(out):
        if "RORM Online.exe" in files:
            _log(f"Entpackt nach {root}")
            return root
    raise ValueError("RORM Online.exe nicht in der Zip gefunden")


# Austausch-Skript (cmd + robocopy, nur Windows-Bordmittel, kein PowerShell: ein verstecktes PowerShell-Skript
# mit "ExecutionPolicy Bypass" halten Virenscanner gern auf). Die Pfade kommen als Umgebungsvariablen (Unicode-sicher,
# keine Anführungszeichen-Probleme), das Skript selbst ist reines ASCII.
# robocopy /E kopiert alles Neue drüber; die Programm-Unterordner _internal (Launcher und Server) werden gespiegelt
# (/MIR), damit keine Reste der alten Version liegen bleiben. user\ wird nie angefasst.
CMD = r"""@echo off
setlocal
echo [%date% %time%] install.cmd gestartet, warte auf Launcher (PID %RORM_PID%)>> "%RORM_LOG%"
set /a n=0
:wait
tasklist /fi "PID eq %RORM_PID%" /nh 2>nul | find " %RORM_PID% " >nul
if errorlevel 1 goto go
set /a n+=1
if %n% geq 60 goto go
ping -n 2 127.0.0.1 >nul
goto wait
:go
rem zusaetzlich warten, bis die alte Exe nicht mehr gesperrt ist (laufende Exe laesst sich nicht zum Schreiben oeffnen)
set /a n=0
:lock
2>nul (>>"%RORM_DST%\RORM Online.exe" (call ))
if not errorlevel 1 goto free
set /a n+=1
if %n% geq 30 goto free
ping -n 2 127.0.0.1 >nul
goto lock
:free
ping -n 2 127.0.0.1 >nul
set /a try=0
:copy
set fail=0
robocopy "%RORM_SRC%" "%RORM_DST%" /E /R:5 /W:1 /NP /NFL /NDL /NJH /NJS /XD "%RORM_SRC%\user" /XF melonDS.toml *.sav *.ml? server_log*.txt server_portlog*.txt server_dslog*.txt lobby_status.json >> "%RORM_LOG%"
if errorlevel 8 set fail=1
robocopy "%RORM_SRC%\_internal" "%RORM_DST%\_internal" /MIR /R:5 /W:1 /NP /NFL /NDL /NJH /NJS >> "%RORM_LOG%"
if errorlevel 8 set fail=1
if exist "%RORM_SRC%\server\_internal" robocopy "%RORM_SRC%\server\_internal" "%RORM_DST%\server\_internal" /MIR /R:5 /W:1 /NP /NFL /NDL /NJH /NJS >> "%RORM_LOG%"
if errorlevel 8 set fail=1
if %fail%==0 goto ok
set /a try+=1
echo [%date% %time%] Kopieren unvollstaendig - neuer Versuch %try%>> "%RORM_LOG%"
if %try% geq 5 goto bad
ping -n 3 127.0.0.1 >nul
goto copy
:ok
echo [%date% %time%] Update installiert>> "%RORM_LOG%"
start "" /d "%RORM_DST%" "%RORM_DST%\RORM Online.exe" --updated
exit /b 0
:bad
echo [%date% %time%] FEHLER: Update nicht vollstaendig installiert>> "%RORM_LOG%"
start "" /d "%RORM_DST%" "%RORM_DST%\RORM Online.exe" --update-failed
exit /b 1
"""


def install(new_dir):
    """Startet den Austausch und kehrt zurück, sobald das Skript nachweislich läuft; der Aufrufer beendet danach
    den Launcher. Startet es nicht (z. B. von einem Virenscanner blockiert), gibt es einen Fehler statt eines
    geschlossenen Launchers ohne Update."""
    if not CAN_INSTALL:
        raise RuntimeError("Automatisches Update nur im fertigen Windows-Paket")
    if not new_dir or not os.path.exists(os.path.join(new_dir, "RORM Online.exe")):
        raise RuntimeError("Update nicht heruntergeladen")
    script = os.path.join(UPD_DIR, "install.cmd")
    with open(script, "w", encoding="ascii", newline="\r\n") as f:
        f.write(CMD)
    env = dict(os.environ, RORM_SRC=new_dir, RORM_DST=paths.BASE, RORM_LOG=LOG, RORM_PID=str(os.getpid()))
    _log(f"Starte Installation: {new_dir} -> {paths.BASE}")
    size0 = os.path.getsize(LOG) if os.path.exists(LOG) else 0
    cmdline = f'cmd.exe /d /s /c ""{script}""'
    NO_WINDOW, NEW_GROUP, BREAKAWAY = 0x08000000, 0x00000200, 0x01000000
    try:      # aus einem evtl. vorhandenen Job-Objekt lösen, sonst stirbt das Skript mit dem Launcher
        p = subprocess.Popen(cmdline, env=env, cwd=UPD_DIR, creationflags=NO_WINDOW | NEW_GROUP | BREAKAWAY, close_fds=True)
    except OSError:
        p = subprocess.Popen(cmdline, env=env, cwd=UPD_DIR, creationflags=NO_WINDOW | NEW_GROUP, close_fds=True)
    for _ in range(50):                      # bis zu 5 s: hat sich das Skript gemeldet?
        time.sleep(0.1)
        if os.path.exists(LOG) and os.path.getsize(LOG) > size0 + 20:
            try:
                if "install.cmd gestartet" in open(LOG, encoding="utf-8", errors="replace").read()[size0:]:
                    return
            except OSError:
                pass
        if p.poll() is not None:
            break
    rc = p.poll()
    _log(f"Installationsskript startet nicht (Rückgabe {rc})")
    raise RuntimeError("Das Installationsskript konnte nicht gestartet werden (Virenscanner?). Bitte die neue Version von der Release-Seite laden.")


def cleanup():
    """Nach einem erfolgreichen Update den Download-Ordner aufräumen (Log bleibt)."""
    for n in ("new", "update.zip", "install.cmd", "install.ps1"):
        p = os.path.join(UPD_DIR, n)
        shutil.rmtree(p, ignore_errors=True) if os.path.isdir(p) else (os.path.exists(p) and os.remove(p))
