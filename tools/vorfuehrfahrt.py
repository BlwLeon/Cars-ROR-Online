#!/usr/bin/env python3
"""Vorführfahrt (Windows): fährt im melonDS-Fenster automatisch, damit man auf dem ANDEREN Bildschirm
(z. B. Moonlight-Fenster zum Server) zuschauen kann, wie das Auto dort ankommt.

Wichtig: melonDS bekommt Tasten nur, solange es das aktive Fenster ist. Deshalb Moonlight (oder was du zum
Zuschauen nimmst) als normales Fenster NEBEN melonDS legen - nicht hineinklicken. Wird melonDS inaktiv,
pausiert die Fahrt (alle Tasten los) und läuft weiter, sobald du wieder in melonDS klickst.

Ablauf: Rennen starten, Countdown abwarten, Vorfuehrfahrt_starten.bat doppelklicken, in 5 s in melonDS klicken.
Die Fahrt wiederholt ein Programm (Gerade, Slalom, Vollbremsung, Sprung, lange Kurven) bis ESC oder 5 Minuten.
Tasten: Gas X, Bremse Z, Springen W, Lenken Pfeil links/rechts (wie im Launcher eingestellt).
Optional: --runden N (Wiederholungen), --server IP[:PORT] (Marken für die Aufzeichnung, siehe ds_messfahrt.py).
"""
import ctypes, socket, sys, time, argparse, os, json
from ctypes import wintypes

if sys.platform != "win32":
    sys.exit("Dieses Skript läuft nur unter Windows.")
ap = argparse.ArgumentParser()
ap.add_argument("--runden", type=int, default=20)
ap.add_argument("--server", default=None)
ARGS = ap.parse_args()

user32 = ctypes.WinDLL("user32", use_last_error=True)
ULONG_PTR = ctypes.c_size_t
class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]
class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]
class _I(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]
class INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", wintypes.DWORD), ("u", _I)]
VK = {"X": 0x58, "Z": 0x5A, "W": 0x57, "LEFT": 0x25, "RIGHT": 0x27, "ESC": 0x1B}
EXT = {"LEFT", "RIGHT"}
held = set()       # Tasten, die laut Programm gerade gedrückt sein sollen
sent = set()       # Tasten, die wirklich gedrückt an Windows gemeldet sind

def _key(name, down):
    vk = VK[name]
    ki = KEYBDINPUT(vk, user32.MapVirtualKeyW(vk, 0), (0 if down else 2) | (1 if name in EXT else 0), 0, 0)
    inp = INPUT(type=1, ki=ki)
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
    (sent.add if down else sent.discard)(name)

def fg_title():
    h = user32.GetForegroundWindow(); n = user32.GetWindowTextLengthW(h)
    b = ctypes.create_unicode_buffer(n + 1); user32.GetWindowTextW(h, b, n + 1)
    return b.value
def melon_active(): return "melonDS" in fg_title()

class Abbruch(Exception): pass
paused_note = [False]
def sync_keys():
    """Gedrückte Tasten nur senden, solange melonDS aktiv ist (sonst landen sie in Moonlight o. ä.)."""
    if melon_active():
        if paused_note[0]: print("  ... weiter"); paused_note[0] = False
        for k in held - sent: _key(k, True)
        for k in sent - held: _key(k, False)
    else:
        for k in list(sent): _key(k, False)
        if not paused_note[0]: print("  (pausiert - melonDS ist nicht aktiv, zum Weiterfahren in melonDS klicken)"); paused_note[0] = True

def wait(sec):
    end = time.time() + sec
    while True:
        if user32.GetAsyncKeyState(VK["ESC"]) & 0x8000: raise Abbruch("ESC")
        sync_keys()
        if not melon_active(): end += 0.01        # Pause verlängert den Abschnitt
        if time.time() >= end: return
        time.sleep(0.01)

def drive(keys, sec):
    held.clear(); held.update(keys); wait(sec)

# Marken (optional, für die Aufzeichnung)
sk = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
targets = [("127.0.0.1", 27015), ("127.0.0.1", 27016)]
for _p in (os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "launcher", "user", "launcher.json"),
           os.path.join(os.environ.get("LOCALAPPDATA", ""), "RORM Online", "user", "launcher.json")):
    try:
        _s = json.load(open(_p, encoding="utf-8")).get("server") or {}
        if _s.get("address"): targets.append((_s["address"], int(_s.get("port", 27015))))
    except (OSError, ValueError): pass
if ARGS.server:
    h, _, p = ARGS.server.partition(":"); targets.append((h, int(p or 27015)))
def mark(name):
    print(f"  {time.strftime('%H:%M:%S')}  {name}")
    for t in targets:
        try: sk.sendto(b"CRRO-MARK vf_" + name.encode(), t)
        except OSError: pass

def runde(n):
    mark(f"runde{n}_gerade");        drive(["X"], 4)
    mark("slalom")
    for _ in range(6):
        drive(["X", "LEFT"], 0.5); drive(["X", "RIGHT"], 0.5)
    mark("gerade");                  drive(["X"], 2)
    mark("vollbremsung");            drive(["Z"], 1.2)
    mark("stand");                   drive([], 1.5)
    mark("anfahren_sprung");         drive(["X"], 2.5); drive(["X", "W"], 0.15); drive(["X"], 2)
    mark("lange_linkskurve");        drive(["X", "LEFT"], 2)
    mark("lange_rechtskurve");       drive(["X", "RIGHT"], 2)
    mark("rollen");                  drive([], 1.5)

print(__doc__)
print("Klicke jetzt ins melonDS-Fenster. Start in 5 Sekunden ...")
for i in range(5, 0, -1):
    print(f"  {i}", end="\r"); time.sleep(1)
print("Los! (ESC = Ende)\n")
start = time.time()
try:
    for n in range(1, ARGS.runden + 1):
        runde(n)
        if time.time() - start > 300: break
    print("\nFertig.")
except Abbruch:
    print("\nBeendet (ESC).")
finally:
    held.clear()
    for k in list(sent): _key(k, False)
    mark("ende")
input("\nEnter zum Schließen ...")
