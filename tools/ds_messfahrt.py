#!/usr/bin/env python3
"""Messfahrt für die Vorausberechnung der Gegner-Autos (Windows).

Fährt ein festes Programm (Gas, Bremse, Lenken, Kreis, Rückwärts, Sprung) per simulierten Tastendrücken
im melonDS-Fenster und schickt vor jedem Abschnitt eine Marke an den Server. Der Server schreibt dann die
Fahrzeug-Blöcke aller Spieler nach server/server_dslog.txt - daraus lässt sich ablesen, welche Bits
Position, Ausrichtung und Tempo enthalten.

Ablauf:
  1. Server + zwei Spieler starten, ein Rennen beginnen (beliebige Strecke mit langer Startgeraden).
  2. Warten, bis der Countdown vorbei ist (Auto steht an der Startlinie).
  3. Dieses Skript starten:  python ds_messfahrt.py      (Doppelklick auf Messfahrt_starten.bat)
  4. In den 8 Sekunden Vorlauf ins melonDS-Fenster des Spielers klicken, der die Messfahrt fährt.
     Den anderen Spieler einfach stehen lassen.
  5. Finger weg von Maus und Tastatur, bis "Fertig" kommt (ca. 80 s). ESC bricht jederzeit ab.

Optionen:
  --server IP[:PORT]   zusätzlich Marken an diesen Server schicken (Standard: 127.0.0.1:27015 und
                       127.0.0.1:27016 = Online-Raum über den Launcher)
  --keine-states       keine Savestates (Shift+F1..F7) anlegen
Tasten (wie im Launcher eingestellt): Gas X, Bremse Z, Springen W, Lenken Pfeil links/rechts.
"""
import ctypes, socket, sys, time, argparse
from ctypes import wintypes

if sys.platform != "win32":
    sys.exit("Dieses Skript läuft nur unter Windows.")

ap = argparse.ArgumentParser()
ap.add_argument("--server", default=None)
ap.add_argument("--keine-states", action="store_true")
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

# virtuelle Tastencodes (unabhängig vom Tastaturlayout: "Z" bleibt Z auch auf QWERTZ)
VK = {"X": 0x58, "Z": 0x5A, "W": 0x57, "LEFT": 0x25, "RIGHT": 0x27, "SHIFT": 0x10, "ESC": 0x1B}
for i in range(1, 10): VK[f"F{i}"] = 0x6F + i
EXT = {"LEFT", "RIGHT"}
held = set()

def key(name, down):
    vk = VK[name]
    flags = (0 if down else 0x0002) | (0x0001 if name in EXT else 0)      # KEYUP, EXTENDEDKEY
    ki = KEYBDINPUT(vk, user32.MapVirtualKeyW(vk, 0), flags, 0, 0)
    inp = INPUT(type=1, ki=ki)
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
    (held.add if down else held.discard)(name)

def release_all():
    for k in list(held): key(k, False)

def fg_title():
    h = user32.GetForegroundWindow()
    n = user32.GetWindowTextLengthW(h)
    b = ctypes.create_unicode_buffer(n + 1); user32.GetWindowTextW(h, b, n + 1)
    return b.value

class Abbruch(Exception): pass

def wait(sec):
    end = time.time() + sec
    while time.time() < end:
        if user32.GetAsyncKeyState(VK["ESC"]) & 0x8000: raise Abbruch("ESC gedrückt")
        if "melonDS" not in fg_title(): raise Abbruch(f"melonDS ist nicht mehr im Vordergrund ({fg_title()!r})")
        time.sleep(0.005)

# ---- Marken an den Server ----
sk = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); sk.settimeout(0.3)
targets = [("127.0.0.1", 27015), ("127.0.0.1", 27016)]
# Server, der im Launcher ausgewählt ist (Tailscale-/Heimnetz-IP) - liegt neben diesem Skript im Projekt
import os, json
for _p in (os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "launcher", "user", "launcher.json"),
           os.path.join(os.environ.get("LOCALAPPDATA", ""), "RORM Online", "user", "launcher.json")):
    try:
        _srv = json.load(open(_p, encoding="utf-8")).get("server") or {}
        if _srv.get("address") and (_srv["address"], int(_srv.get("port", 27015))) not in targets:
            targets.append((_srv["address"], int(_srv.get("port", 27015))))
    except (OSError, ValueError):
        pass
if ARGS.server:
    h, _, p = ARGS.server.partition(":"); targets.append((h, int(p or 27015)))
marks = []
def mark(name):
    marks.append((time.time(), name)); print(f"  {time.strftime('%H:%M:%S')}  {name}")
    for t in targets:
        try: sk.sendto(b"CRRO-MARK " + name.encode(), t)
        except OSError: pass

def server_check():
    ok = []
    for t in targets:
        try:
            sk.sendto(b"CRRO-MARK messfahrt_vorbereitung", t)
            d, a = sk.recvfrom(64)
            if d.startswith(b"CRRO-MARK!"): ok.append(t)
        except OSError: pass
    return ok

state_n = 0
def savestate():
    global state_n
    if ARGS.keine_states or state_n >= 9: return
    state_n += 1
    mark(f"savestate{state_n}")
    key("SHIFT", True); time.sleep(0.05); key(f"F{state_n}", True); time.sleep(0.08)
    key(f"F{state_n}", False); time.sleep(0.05); key("SHIFT", False)
    wait(0.8)

def hold(keys, sec):
    for k in keys: key(k, True)
    try: wait(sec)
    finally:
        for k in keys: key(k, False)

def stop(sec=2.0):
    hold(["Z"], 2.0); wait(sec)

# ---- Programm: (Name, Schritte) ----
def programm():
    mark("stand"); savestate(); wait(3)

    mark("gerade_gas"); hold(["X"], 4)
    mark("rollen"); wait(2)
    mark("bremsen"); hold(["Z"], 2.5)
    mark("stand"); wait(2)

    mark("kurve_links_anlauf"); savestate(); hold(["X"], 2)
    mark("kurve_links"); hold(["X", "LEFT"], 2)
    mark("gerade_nach_kurve"); hold(["X"], 1)
    mark("bremsen"); stop()

    mark("kurve_rechts_anlauf"); savestate(); hold(["X"], 2)
    mark("kurve_rechts"); hold(["X", "RIGHT"], 2)
    mark("gerade_nach_kurve"); hold(["X"], 1)
    mark("bremsen"); stop()

    mark("kreis_links"); savestate(); hold(["X", "LEFT"], 7)
    mark("bremsen"); stop()

    mark("rueckwaerts"); savestate(); hold(["Z"], 3)
    mark("stand"); wait(2)

    mark("lenken_im_stand_links"); hold(["LEFT"], 1.5)
    mark("stand"); wait(1)
    mark("lenken_im_stand_rechts"); hold(["RIGHT"], 1.5)
    mark("stand"); wait(1)

    mark("sprung_im_stand"); savestate(); hold(["W"], 0.15); wait(2)

    mark("sprung_anlauf"); hold(["X"], 2.5)
    mark("sprung_fahrt"); key("W", True); hold(["X"], 0.15); key("W", False); hold(["X"], 2)
    mark("bremsen"); stop()

    mark("gas_tippen")
    for _ in range(5):
        hold(["X"], 0.3); wait(0.7)
    mark("bremsen"); stop()

    mark("stand_ende"); savestate(); wait(3)
    mark("ende")

print(__doc__.split("Optionen:")[0])
ok = server_check()
if ok:
    print(f"Server antwortet ({ok[0][0]}:{ok[0][1]}) - Fahrzeugdaten werden aufgezeichnet.")
else:
    print("FEHLER: kein Server hat geantwortet (" + ", ".join(f"{h}:{p}" for h, p in targets) + ").\n"
          "Läuft der Server mit dem neuen Stand? Bei einem anderen Server: Messfahrt_starten.bat --server <IP>")
    input("Ohne Aufzeichnung ist die Fahrt nutzlos - Enter zum Beenden ..."); sys.exit(1)
print("\nKlicke jetzt ins melonDS-Fenster des Spielers, der fährt. Start in 8 Sekunden ...")
for i in range(8, 0, -1):
    print(f"  {i}", end="\r"); time.sleep(1)
if "melonDS" not in fg_title():
    sys.exit(f"\nAbgebrochen: Im Vordergrund ist nicht melonDS, sondern {fg_title()!r}.")
print("Los! (ESC = Abbruch)\n")
try:
    programm()
    print("\nFertig. Bitte schicken: server/server_dslog.txt, server_log.txt"
          + ("" if ARGS.keine_states else " und die Savestates (melonDS-Ordner, *.ml1 ... *.ml7)") + ".")
except Abbruch as e:
    mark("abbruch"); print(f"\nAbgebrochen: {e}")
finally:
    release_all()
    try:
        with open("messfahrt_marken.txt", "w", encoding="utf-8") as f:
            for t, n in marks: f.write(f"{t:.3f} {n}\n")
    except OSError: pass
input("\nEnter zum Schließen ...")
