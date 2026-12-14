"""Race-O-Rama Online – Launcher.

Fenster: pywebview (unter Windows Edge WebView2), Oberfläche in ui/.
Start im Entwicklungsmodus:  python main.py
"""
import os, sys, threading, time


def _unblock_own_files():
    """Dateien aus einer heruntergeladenen Zip tragen unter Windows die Markierung "aus dem Internet"
    (Zone.Identifier). Das .NET-Framework lädt dann Python.Runtime.dll nicht, und pywebview startet nicht
    ("Failed to resolve Python.Runtime.Loader.Initialize"). Markierung bei den eigenen Dateien entfernen."""
    if not getattr(sys, "frozen", False) or sys.platform != "win32":
        return
    for root, _dirs, files in os.walk(os.path.dirname(sys.executable)):
        for f in files:
            try:
                os.remove(os.path.join(root, f) + ":Zone.Identifier")
            except OSError:
                pass


def _server_mode():
    """macOS-Paket: "RORM Online --server ..." startet den mitgelieferten Server statt des Launchers."""
    if "--server" not in sys.argv:
        return
    import runpy
    here = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    src = os.path.join(here, "server", "server.py")
    if not os.path.exists(src):
        src = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server", "server.py")
    sys.argv = [src] + [a for a in sys.argv[1:] if a != "--server"]
    try:
        runpy.run_path(src, run_name="__main__")
    except KeyboardInterrupt:
        pass
    sys.exit(0)


_server_mode()
_unblock_own_files()
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from core import paths, settings, rom, melon, servers, save, history, pad, i18n, nat, updater  # noqa: E402
from core.i18n import T  # noqa: E402

VERSION = "1.0.0-beta9"
RANKED_DISCORD = "https://discord.gg/J65zgFV8b9"   # Community-Discord für den Ranglistenmodus (permanenter Link)
RANKED_LINKS = {RANKED_DISCORD}


class Api:
    def __init__(self):
        self.s = settings.load()
        i18n.set_lang(self.s["lang"] or "en")
        # mit Unterstrich: pywebview reicht öffentliche Attribute an JavaScript weiter und durchsucht sie dabei
        # rekursiv - beim Fenster-Objekt landet es in den .NET/WebView2-Innereien (falscher Thread, Endlos-
        # Rekursion; laut crash_log genau beim Start). Das war vermutlich der Start-Hänger.
        self._window = None
        self.srv_info = None          # letzter Stand des ausgewählten Servers (None = nicht erreichbar)
        self._upd = None              # gefundenes Update (updater.check)
        self._upd_res = None
        self._updjob = updater.Job()
        def _plog(m):
            with open(os.path.join(paths.USER_DIR, "launcher_log.txt"), "a", encoding="utf-8") as f:
                f.write(time.strftime("[%H:%M:%S] ") + m + "\n")
        pad.LOG = _plog
        self.srv_checked = 0.0
        self._hist_lock = threading.Lock()
        self._relay = nat.ClientRelay(log=_plog)   # Online-Lobby: lokaler Weiterleiter zum Host
        threading.Thread(target=self._watch_server, daemon=True).start()

    def _watch_server(self):
        while True:
            srv = self.s["server"]
            try:
                self.srv_info = servers.probe(srv["address"], srv["port"])
            except Exception:
                self.srv_info = None
            self.srv_checked = time.time()
            n = getattr(self, "_wn", 0) + 1; self._wn = n
            if self.srv_info and n % 8 == 1:      # gleich zu Beginn, dann alle ~30 s: Rennen abholen + Fahrername melden
                self._sync_history()
            time.sleep(4)

    def _driver_name(self):
        try:
            p = next((p for p in save.profiles() if p.get("online") and p["used"]), None)
            if p:
                return p["name"]
        except Exception:
            pass
        return self.s.get("player_name") or ""

    def _sync_history(self):
        """Rennverlauf vom ausgewählten Server holen und in user/history.json übernehmen."""
        srv = self.s["server"]
        try:
            races = servers.fetch_history(srv["address"], srv["port"], self.s["mac"], self._driver_name())
            if races:
                with self._hist_lock:
                    return history.add(races, self.s["mac"])
        except Exception:
            pass
        return None

    # ---------- allgemein ----------
    def state(self):
        if not _UI_SEEN[0]:
            _step("Oberfläche geladen")
        _UI_SEEN[0] = time.time()
        s = self.s
        crash = melon.crashed()
        if crash is not None:
            with open(os.path.join(paths.USER_DIR, "launcher_log.txt"), "a", encoding="utf-8") as f:
                f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + f"melonDS beendet mit Code {crash & 0xFFFFFFFF:#x}\n")
        return {"version": VERSION, "lang": s["lang"], "auto_nav": s.get("auto_nav", True), "predict": s.get("predict", True), "unlock_all": s.get("unlock_all", True), "intro_seen": s.get("intro_seen", False), "ranked": s.get("ranked", False), "ranked_seen": s.get("ranked_seen", False), "ranked_discord": RANKED_DISCORD, "update_check": s.get("update_check", True), "setup_done": s["setup_done"] and rom.is_ready(),
                "server": s["server"], "server_name": s["server_name"] or os.environ.get("COMPUTERNAME", "Mein Server"),
                "mac": s["mac"], "melon": os.path.exists(paths.MELON_EXE), "playing": melon.running(),
                "hosting": servers.host_running(), "pad": pad.available(), "pad_error": pad.ERROR, "crash": crash,
                "lobby": bool(self._lobby_url()), "lobby_private": s.get("lobby_private", False),
                "lobby_host": servers.lobby_status(), "discord_user": s.get("discord_user", ""), "lobby_room": s["server"].get("lobby"),
                "srv_online": self.srv_info is not None, "srv_checked": self.srv_checked > 0,
                "srv_players": (self.srv_info or {}).get("players"), "srv_ping": (self.srv_info or {}).get("ping_ms")}

    def set_intro_seen(self):
        self.s["intro_seen"] = True
        settings.save(self.s)
        return True

    def set_ranked(self, on):
        self.s["ranked"] = bool(on)
        if on:
            self.s["ranked_seen"] = True
        settings.save(self.s)
        return self.s["ranked"]

    def open_url(self, url):
        # nur feste, bekannte Ziele (kein beliebiges Öffnen aus der Oberfläche)
        if url not in RANKED_LINKS and not url.startswith(updater.RELEASES):
            return False
        import webbrowser
        return webbrowser.open(url)

    # ---------- Updates (GitHub-Releases) ----------
    def update_check(self, manual=False):
        """Suche im Hintergrund starten (Netzwerk kann dauern; die Oberfläche fragt update_status() ab).
        Beim Start (manual=False) nur, wenn eingeschaltet; eine übersprungene Version wird dann nicht angeboten."""
        if not manual and not self.s.get("update_check", True):
            self._upd_res = {"update": False, "off": True}
            return False
        self._upd_res = None
        # Test des Updaters: "--pretend-version 1.0.0-beta6" tut so, als wäre diese Version installiert
        cur = sys.argv[sys.argv.index("--pretend-version") + 1] if "--pretend-version" in sys.argv[:-1] else VERSION
        def run():
            r = updater.check(cur)
            self._upd = r if r.get("update") else None
            if r.get("error"):
                _step(f"Update-Prüfung fehlgeschlagen: {r['error']}")
            elif r.get("update"):
                _step(f"Update verfügbar: {r['version']}")
                if not manual and self.s.get("update_skip") == r["version"]:
                    r = {"update": False, "skipped": r["version"]}
            self._upd_res = r
        threading.Thread(target=run, daemon=True).start()
        return True

    def update_status(self):
        return self._upd_res          # None = Suche läuft noch

    def set_update_check(self, on):
        self.s["update_check"] = bool(on)
        settings.save(self.s)
        return self.s["update_check"]

    def update_skip(self, version):
        self.s["update_skip"] = str(version)
        settings.save(self.s)
        return True

    def update_start(self):
        if not getattr(self, "_upd", None) or not self._upd.get("can_install"):
            return {"ok": False, "msg": T("upd_err_noinst")}
        if melon.running():
            return {"ok": False, "msg": T("upd_err_playing")}
        self._updjob.start(self._upd)
        return {"ok": True}

    def update_progress(self):
        p = self._updjob.progress()
        if p["state"] == "ready":
            if melon.running():
                return {"state": "error", "error": T("upd_err_playing")}
            try:
                updater.install(self._updjob.new_dir)
            except Exception as e:
                return {"state": "error", "error": str(e)}
            self._updjob.state = "installing"
            _step("Update wird installiert - Launcher beendet sich")
            threading.Timer(0.6, lambda: self._window and self._window.destroy()).start()
            return {"state": "installing"}
        return p

    def update_result(self):
        """Nach dem Neustart: Ergebnis des Updates (aus den Startargumenten)."""
        if "--updated" in sys.argv:
            updater.cleanup()
            return {"ok": True, "version": VERSION}
        if "--update-failed" in sys.argv:
            return {"ok": False, "log": updater.LOG}
        return None

    def set_unlock_all(self, on):
        self.s["unlock_all"] = bool(on)
        settings.save(self.s)
        return self.s["unlock_all"]

    def set_predict(self, on):
        self.s["predict"] = bool(on)
        settings.save(self.s)
        return self.s["predict"]

    def set_auto_nav(self, on):
        self.s["auto_nav"] = bool(on)
        settings.save(self.s)
        return self.s["auto_nav"]

    def set_lang(self, lang):
        self.s["lang"] = lang if lang in ("en", "de") else "en"
        i18n.set_lang(self.s["lang"])
        settings.save(self.s)
        return self.s["lang"]

    # ---------- Ersteinrichtung ----------
    def pick_rom(self):
        import webview
        kind = getattr(getattr(webview, "FileDialog", None), "OPEN", None) or webview.OPEN_DIALOG
        try:
            r = self._window.create_file_dialog(kind, allow_multiple=False,
                                               file_types=("Nintendo DS ROM (*.nds)", "All files (*.*)"))
        except ValueError:          # ältere/neuere pywebview-Versionen mit anderer Filter-Prüfung
            r = self._window.create_file_dialog(kind, allow_multiple=False)
        if not r:
            return None
        return r if isinstance(r, str) else r[0]

    def setup_rom(self, path):
        res = rom.patch(path)
        if res["ok"]:
            self.s["setup_done"] = True
            self.s["rom_source"] = path
            self.s["elf_hash"] = rom.elf_hash()
            settings.save(self.s)
        return res

    # ---------- Server ----------
    def search_servers(self):
        try:
            return {"ok": True, **servers.search()}
        except Exception as e:
            return {"ok": False, "msg": str(e), "servers": []}

    def select_server(self, name, address, port=27015):
        try:
            rom.resolve(address)
        except OSError:
            return {"ok": False, "msg": T("addr_unknown", a=address)}
        self._relay.stop()
        self.s["server"] = {"name": name or address, "address": address.strip(), "port": int(port)}
        settings.save(self.s)
        self.srv_info = servers.probe(address, port)
        return {"ok": True, "online": self.srv_info is not None}

    # ---------- Online-Lobby (ohne VPN) ----------
    def _lobby_url(self):
        return (self.s.get("lobby_url") or nat.LOBBY_DEFAULT).strip()

    def lobby_rooms(self):
        """Öffentliche Räume - nur auf Knopfdruck (spart Anfragen beim kostenlosen Worker-Kontingent)."""
        if not self._lobby_url():
            return {"ok": False, "msg": T("lobby_none")}
        try:
            return {"ok": True, "rooms": nat.rooms(self._lobby_url(), nat.MOD_VER)}
        except Exception as e:
            return {"ok": False, "msg": T("lobby_unreachable", e=e)}

    def _join(self, code):
        ok, err = self._relay.join(self._lobby_url(), code, nat.MOD_VER, self._driver_name())
        if ok:
            return None
        return T({"room not found": "lobby_err_room", "version": "lobby_err_ver", "stun": "lobby_err_stun",
                  "punch": "lobby_err_punch"}.get(err, "lobby_err_other"), e=err)

    def join_room(self, code, name=""):
        code = "".join(ch for ch in str(code) if ch.isdigit())[:4]
        if len(code) != 4:
            return {"ok": False, "msg": T("lobby_err_code")}
        if not self._lobby_url():
            return {"ok": False, "msg": T("lobby_none")}
        try:
            err = self._join(code)
        except Exception as e:
            err = T("lobby_unreachable", e=e)
        if err:
            return {"ok": False, "msg": err}
        self.s["server"] = {"name": name or T("lobby_room_n", c=code), "address": "127.0.0.1",
                            "port": nat.RELAY_PORT, "lobby": code}
        settings.save(self.s)
        self.srv_info = servers.probe("127.0.0.1", nat.RELAY_PORT, timeout=2.0)
        return {"ok": True, "online": self.srv_info is not None}

    def set_lobby_private(self, on):
        self.s["lobby_private"] = bool(on)
        settings.save(self.s)
        return self.s["lobby_private"]

    def link_discord(self, code):
        """Ranked: Launcher mit dem Discord-Konto verknüpfen (Code von /link im Discord)."""
        code = "".join(ch for ch in str(code).upper() if ch.isalnum())[:8]
        if len(code) < 4:
            return {"ok": False, "msg": T("link_err_code")}
        if not self._lobby_url():
            return {"ok": False, "msg": T("lobby_none")}
        try:
            r = nat.link(self._lobby_url(), code, self.s["mac"].upper(), self._driver_name())
        except Exception as e:
            return {"ok": False, "msg": T("lobby_unreachable", e=e)}
        if not r.get("ok"):
            err = r.get("error", "")
            key = {"bot offline": "link_err_offline", "timeout": "link_err_offline"}.get(err, "link_err_bad")
            return {"ok": False, "msg": T(key, e=err)}
        self.s["discord_user"] = r.get("user", "")
        settings.save(self.s)
        return {"ok": True, "user": self.s["discord_user"]}

    def host(self, name, online=False, ranked=""):
        self.s["server_name"] = name
        settings.save(self.s)
        lobby = self._lobby_url() if online else None
        rc = "".join(ch for ch in str(ranked or "").upper() if ch.isalnum())[:8]
        if rc and len(rc) < 4:
            return {"ok": False, "msg": T("ranked_err_code")}
        servers.start_host(name, lobby, self.s.get("lobby_private", False), rc if lobby else None)
        time.sleep(0.8)
        ip = servers.tailscale_ip()
        if not self.s["server"]["address"] or self.s["server"]["address"] in ("", "127.0.0.1"):
            self.s["server"] = {"name": name or "Mein Server", "address": "127.0.0.1", "port": 27015}
            settings.save(self.s)
        if self.s["server"].get("lobby"):          # wer selbst hostet, spielt auf dem eigenen Server
            self._relay.stop()
            self.s["server"] = {"name": name or "Mein Server", "address": "127.0.0.1", "port": 27015}
            settings.save(self.s)
        addrs = [{"ip": a, "name": n} for a, _p, n in servers.local_ifaces() if a != ip]
        ok = servers.host_running()
        if not ok:
            err = servers.start_error()
            self._relay.log("Server-Start fehlgeschlagen: " + (err or "?"))
            return {"ok": False, "msg": err, "tailscale_ip": ip, "addrs": addrs}
        return {"ok": True, "tailscale_ip": ip, "addrs": addrs}

    def host_console(self, offset=0):
        """Server-Konsole für den Launcher (ohne IP-Adressen; volle Details stehen in server_log.txt)."""
        text, off = servers.console(int(offset or 0))
        return {"text": text, "offset": off, "running": servers.host_running()}

    def host_console_window(self):
        try:
            return servers.open_console_window()
        except Exception as e:
            return str(e)

    def stop_host(self):
        servers.stop_host()
        return {"ok": True}

    def my_tailscale_ip(self):
        return servers.tailscale_ip()

    # ---------- Spielen ----------
    def play(self, mode="join"):
        if melon.running():
            return {"ok": False, "msg": T("already_running")}
        try:
            # neue Mod-Version mitgeliefert -> ROM aus der eigenen Original-ROM neu erstellen
            h = rom.elf_hash()
            if h and h != self.s.get("elf_hash") and not (self.s.get("rom_source") and os.path.exists(self.s["rom_source"])):
                # neue Mod-Version, aber die Original-ROM ist verschoben/gelöscht: NICHT mit der alten Version
                # weiterspielen (Mitspieler hätten eine andere Netz-Version -> Desyncs), sondern neu auswählen lassen
                return {"ok": False, "need_rom": True, "msg": T("rom_source_missing")}
            if h and h != self.s.get("elf_hash"):
                r = rom.patch(self.s["rom_source"])
                if not r["ok"]:
                    return r
                self.s["elf_hash"] = h
                settings.save(self.s)
            # Ohne Fahrernamen kann kein Spielstand-Profil angelegt werden -> erst Namen festlegen lassen
            # (früher: stiller Rückgriff auf den Windows-Benutzernamen bzw. leerer Name am Mac)
            profs0 = save.profiles() if os.path.exists(paths.SAVE) else []
            if not (self.s.get("player_name") or "").strip() and not any(p["used"] and p["name"] for p in profs0):
                return {"ok": False, "need_name": True, "msg": T("need_name")}
            trial = mode == "trial"      # Time Trial: offline üben, kein Server/keine Lobby nötig
            srv = self.s["server"]
            ip = None
            if not trial:
                if srv.get("lobby") and not self._relay.running:     # Lobby-Raum: Verbindung (neu) aufbauen
                    err = self._join(srv["lobby"])
                    if err:
                        return {"ok": False, "offline": True, "msg": err}
                info = servers.probe(srv["address"], srv["port"], timeout=2.0)
                self.srv_info = info
                if info is None:
                    return {"ok": False, "offline": True,
                            "msg": T("server_offline", n=srv.get("name") or srv["address"], a=f'{srv["address"]}:{srv["port"]}')}
                ip = rom.set_server(srv["address"], srv["port"])
            profs = save.profiles() if os.path.exists(paths.SAVE) else []
            used = [p for p in profs if p["used"]]
            slot = used[0]["slot"] if used else None
            if self.s.get("unlock_all", True):
                # Online-Profil (Platz 3, alles freigeschaltet) mit dem Fahrernamen
                name = self.s.get("player_name") or next((p["name"] for p in used if not p.get("online")), "") \
                    or next((p["name"] for p in used), "")
                slot = save.ensure_online_profile(name)
                if not self.s.get("player_name"):
                    self.s["player_name"] = save.profiles()[slot]["name"]
                    settings.save(self.s)
                used = [p for p in save.profiles() if p["used"]]
            auto = 4 if trial else ({"host": 2, "join": 3}.get(mode, 1) if self.s.get("auto_nav", True) else 0)
            rom.set_auto(auto, slot)
            rom.set_pred(self.s.get("predict", True))
            names = [p["name"] for p in used if p["slot"] == slot] or [p["name"] for p in used]
            melon.prepare(self.s["mac"], names[0] if names else "")
            melon.start(paths.ROM_OUT, melon.get_display().get("fullscreen", False))
            # dem Server den Fahrernamen zu dieser MAC nennen (für Rennverlauf/Statistik)
            nm = names[0] if names else ""
            if not trial:
                threading.Thread(target=lambda: servers.fetch_history(srv["address"], srv["port"], self.s["mac"], nm),
                                 daemon=True).start()
            return {"ok": True, "ip": ip}
        except OSError as e:
            return {"ok": False, "msg": T("server_unresolvable", e=e)}
        except Exception as e:
            return {"ok": False, "msg": str(e)}

    # ---------- Einstellungen ----------
    def get_bindings(self):
        b = melon.get_bindings()
        b["keys"] = melon.DS_KEYS
        b["hotkeys"] = list(melon.HOTKEYS)
        b["pads"] = pad.list_pads()
        b["pad_ok"], b["pad_error"] = bool(pad.available()), pad.ERROR
        if pad.ERROR and not getattr(self, "_pad_err_logged", False):
            self._pad_err_logged = True
            with open(os.path.join(paths.USER_DIR, "launcher_log.txt"), "a", encoding="utf-8") as f:
                f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + "Controller: " + pad.ERROR + "\n")
        b["joy_labels"] = {k: pad.label(v) for k, v in b["joystick"].items()}
        return b

    def pad_list(self, rescan=False):
        """Controller-Liste für die Controller-Seite (wird dort alle paar Sekunden abgefragt)."""
        pads = pad.rescan() if rescan else pad.list_pads()
        return {"pads": pads, "pad_ok": bool(pad.available()), "pad_error": pad.ERROR}

    def set_key(self, name, value):
        melon.set_bindings(keyboard={name: value})
        return True

    def set_joy(self, name, value):
        melon.set_bindings(joystick={name: value})
        return pad.label(value)

    def set_joystick_id(self, idx):
        melon.set_bindings(joystick_id=idx)
        return True

    def capture_pad(self, idx=None):
        v, which = pad.capture(None if idx is None else int(idx))
        if which is not None:                      # an diesem Controller wurde gedrückt -> für melonDS übernehmen
            melon.set_bindings(joystick_id=which)
        return {"value": v, "label": pad.label(v), "pad": which}

    def reset_keys(self):
        melon.set_bindings(keyboard={k: v for k, v in melon.DEFAULT_KEYS.items()})
        return self.get_bindings()

    def get_display(self):
        return melon.get_display()

    def set_display(self, d):
        melon.set_display(d)
        return True

    # ---------- Profil ----------
    def profile(self):
        try:
            prof = save.profiles()
            err = None
        except Exception as e:
            prof, err = [], str(e)
        h = self._sync_history() or history.load()
        online = next((p for p in prof if p.get("online")), None)
        story = next((p["name"] for p in prof if p["used"] and not p.get("online")), "")
        return {"profiles": prof, "error": err, "summary": history.summary(h), "history": h[-50:][::-1],
                "driver": (online or {}).get("name") or self.s.get("player_name") or story,
                "mac": self.s["mac"], "name_max": save.NAME_MAX}

    def set_driver_name(self, name):
        """Online-Fahrername: steht im Online-Profil (Platz 3) und wird beim nächsten Start dafür benutzt."""
        name = (name or "").strip()
        if not name or len(name) > save.NAME_MAX:
            return {"ok": False, "msg": T("name_len", n=save.NAME_MAX)}
        if any(c not in save.ALLOWED for c in name):
            return {"ok": False, "msg": T("name_chars")}
        if os.path.exists(paths.SAVE) and any(p.get("online") for p in save.profiles()):
            r = self.set_name(save.ONLINE_SLOT, name)
            if not r.get("ok"):
                return r
        self.s["player_name"] = name
        settings.save(self.s)
        return {"ok": True}

    def set_name(self, slot, name):
        if melon.running():
            return {"ok": False, "msg": T("close_game_first")}
        try:
            save.set_name(int(slot), name)
            if int(slot) == save.ONLINE_SLOT:
                self.s["player_name"] = name.strip()
                settings.save(self.s)
            return {"ok": True}
        except Exception as e:
            return {"ok": False, "msg": str(e)}

    def open_folder(self, which):
        p = {"user": paths.USER_DIR, "melon": paths.MELON_DIR}.get(which, paths.BASE)
        os.makedirs(p, exist_ok=True)
        if sys.platform == "win32":
            os.startfile(p)
        elif sys.platform == "darwin":
            import subprocess
            subprocess.Popen(["open", p])
        return True


def _log_errors(cls):
    """Jede API-Methode: Fehler ins Logbuch (user/launcher_log.txt) schreiben und sichtbar zurückgeben."""
    import functools, traceback
    def wrap(fn):
        @functools.wraps(fn)
        def inner(*a, **kw):
            try:
                return fn(*a, **kw)
            except Exception as e:
                try:
                    with open(os.path.join(paths.USER_DIR, "launcher_log.txt"), "a", encoding="utf-8") as f:
                        f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + fn.__name__ + "\n" + traceback.format_exc() + "\n")
                except OSError:
                    pass
                return {"ok": False, "error": True, "msg": f"{type(e).__name__}: {e}"}
        return inner
    for name, fn in list(vars(cls).items()):
        if callable(fn) and not name.startswith("_"):
            setattr(cls, name, wrap(fn))
    return cls


_log_errors(Api)


def _fatal(msg):
    """Startfehler: ins Logbuch schreiben und als normales Windows-Meldungsfenster zeigen."""
    try:
        with open(os.path.join(paths.USER_DIR, "launcher_log.txt"), "a", encoding="utf-8") as f:
            f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + "Startfehler\n" + msg + "\n")
    except OSError:
        pass
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, msg[-1500:] + "\n\n(user\\launcher_log.txt)",
                                         "Race-O-Rama Online", 0x10)
    elif sys.platform == "darwin":
        import subprocess
        txt = (msg[-800:] + "\n\n(user/launcher_log.txt)").replace("\\", "/").replace('"', "'")
        subprocess.run(["osascript", "-e", f'display alert "Race-O-Rama Online" message "{txt}" as critical'])
    else:
        print(msg, file=sys.stderr)


def _crash_logging():
    """Abstürze ohne Python-Fehlermeldung (z.B. in WebView2/.NET/SDL) landen in user/crash_log.txt."""
    try:
        os.makedirs(paths.USER_DIR, exist_ok=True)
        p = os.path.join(paths.USER_DIR, "crash_log.txt")
        if os.path.exists(p) and os.path.getsize(p) > 512 * 1024:
            os.replace(p, p + ".old")
        f = open(p, "a", encoding="utf-8", buffering=1)
        f.write(time.strftime("\n=== Start %Y-%m-%d %H:%M:%S ") + f"v{VERSION} pid {os.getpid()} ===\n")
        import faulthandler
        faulthandler.enable(file=f, all_threads=True)
        def hook(a):
            import traceback
            f.write(time.strftime("[%H:%M:%S] ") + f"Fehler im Thread {a.thread.name if a.thread else '?'}:\n")
            f.write("".join(traceback.format_exception(a.exc_type, a.exc_value, a.exc_traceback)))
        threading.excepthook = hook
        import atexit
        atexit.register(lambda: f.write(time.strftime("[%H:%M:%S] ") + "Prozess endet\n"))
        # pywebview meldet Probleme mit WebView2 über sein Logging -> mitschreiben
        import logging
        h = logging.StreamHandler(f); h.setLevel(logging.WARNING)
        h.setFormatter(logging.Formatter("[%(asctime)s] %(name)s %(levelname)s: %(message)s", "%H:%M:%S"))
        logging.getLogger("pywebview").addHandler(h)
        return f
    except Exception:
        return None


_CRASHLOG = None


_UI_SEEN = [0.0]


def _ui_watchdog():
    """Meldet sich die Oberfläche nicht (kein state()-Aufruf), alle Python-Threads ins crash_log schreiben.
    So sehen wir beim nächsten Hänger, woran es liegt."""
    import faulthandler
    t0 = time.time()

    def run():
        dumped = False
        while True:
            time.sleep(2)
            last = _UI_SEEN[0]
            if last:      # nur den Start überwachen: im Hintergrund drosselt WebView2 die Timer (sonst Fehlalarm)
                if dumped: _step("Oberfläche reagiert wieder")
                return
            stale = time.time() - t0 > 20
            if stale and not dumped and _CRASHLOG:
                dumped = True
                _step("WARNUNG: Oberfläche reagiert nicht - Stand aller Threads:")
                try:
                    faulthandler.dump_traceback(file=_CRASHLOG, all_threads=True)
                except Exception:
                    pass
            elif not stale and dumped:
                dumped = False
                _step("Oberfläche reagiert wieder")
    threading.Thread(target=run, daemon=True, name="ui-watchdog").start()


def _step(msg):
    """Startschritte im crash_log mitschreiben - zeigt, in welcher Phase ein stiller Absturz passiert."""
    if _CRASHLOG:
        try:
            _CRASHLOG.write(time.strftime("[%H:%M:%S] ") + msg + "\n")
        except Exception:
            pass


def main():
    global _CRASHLOG
    log = _CRASHLOG = _crash_logging()
    try:
        _run()
        if log:
            log.write(time.strftime("[%H:%M:%S] ") + "normal beendet\n")
    except Exception:
        import traceback
        _fatal(traceback.format_exc())


def _clear_ui_cache(store):
    """WebView2 hält mit dauerhaftem Profil (private_mode=False) app.js/index.html im Cache - nach einem Update
    zeigte der Launcher dann noch die alte Oberfläche. Ändern sich die UI-Dateien, den Cache vor dem Start leeren
    (Einstellungen/localStorage bleiben)."""
    import hashlib, shutil
    h = hashlib.sha1()
    try:
        for n in sorted(os.listdir(paths.UI_DIR)):
            fp = os.path.join(paths.UI_DIR, n)
            if os.path.isfile(fp):
                st = os.stat(fp); h.update(f"{n}:{st.st_size}:{int(st.st_mtime)};".encode())
    except OSError:
        return
    mark = os.path.join(store, "ui_stamp.txt")
    try:
        if open(mark, encoding="utf-8").read().strip() == h.hexdigest():
            return
    except OSError:
        pass
    for sub in ("Cache", "Code Cache", "GPUCache", "Service Worker"):
        shutil.rmtree(os.path.join(store, "EBWebView", "Default", sub), ignore_errors=True)
    try:
        os.makedirs(store, exist_ok=True)
        with open(mark, "w", encoding="utf-8") as f:
            f.write(h.hexdigest())
    except OSError:
        pass
    _step("UI-Cache geleert (neue Oberfläche)")


def _ui_port():
    """Eigener Port für den internen Oberflächen-Server dieser Installation. pywebview nimmt sonst bei dauerhaftem
    Profil immer 42001: Läuft schon ein Launcher aus einem anderen Ordner, zeigt das neue Fenster dessen (alte)
    Oberfläche an, und WebView2 speichert sie zwischen. Port aus dem Ordnerpfad -> pro Installation gleich
    (Einstellungen im Browser-Speicher bleiben), zwischen Installationen verschieden; belegt -> nächster freie."""
    import hashlib, socket
    base = 42100 + int(hashlib.sha1(paths.BASE.lower().encode("utf-8", "replace")).hexdigest(), 16) % 6000
    for port in list(range(base, base + 20)) + [0]:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            s.bind(("127.0.0.1", port))
            return s.getsockname()[1]
        except OSError:
            continue
        finally:
            s.close()
    return None


def _run():
    import webview
    paths.mac_install_melon()
    api = Api()
    win = webview.create_window("Race-O-Rama Online", os.path.join(paths.UI_DIR, "index.html"), js_api=api,
                                width=1100, height=700, min_size=(940, 600), background_color="#0E1014")
    api._window = win
    _step("Fenster angelegt, starte WebView")
    # bewusst keine Fenster-Ereignisse (events.loaded/closed): die laufen im Fenster-Thread und können sich
    # unter Windows mit gleichzeitigen API-Aufrufen gegenseitig blockieren. "Oberfläche geladen" meldet state().
    # Eigener WebView2-Datenordner je Installation: zwei Launcher gleichzeitig (z.B. zwei Testordner)
    # oder ein noch laufender WebView2-Rest der letzten Sitzung blockieren sich so nicht gegenseitig.
    store = os.path.join(paths.USER_DIR, "webview")
    _clear_ui_cache(store)
    # private_mode=False: WebView2-Profil wiederverwenden. Im privaten Modus legt WebView2 bei JEDEM Start ein
    # frisches Profil an (inkl. Komponenten-Downloads/Virenscan der neuen Dateien) - genau dabei hing der
    # Launcher laut Windows-Ereignisanzeige gelegentlich 20-35 s ("reagiert nicht").
    _ui_watchdog()
    try:
        try:
            port = _ui_port()
            _step(f"Oberfläche über Port {port}")
            webview.start(debug="--debug" in sys.argv, storage_path=store, private_mode=False, http_port=port)
        except TypeError:          # ältere pywebview-Version ohne storage_path/private_mode
            webview.start(debug="--debug" in sys.argv)
    finally:
        # Eigener Server und Online-Weiterleiter hängen am Launcher-Prozess. Läuft das Spiel noch, bleiben beide
        # (ohne Fenster) aktiv, bis melonDS geschlossen wird - sonst reißt das Schließen des Launchers mitten im
        # Rennen die Verbindung ab (Mitspieler bzw. man selbst fliegt nach 8 s raus).
        try:
            if melon.running() and (servers.host_running() or api._relay.running):
                _step("Fenster zu, Spiel läuft noch - Server/Weiterleitung bleiben bis melonDS geschlossen wird")
                while melon.running():
                    time.sleep(1)
            servers.stop_host(); api._relay.stop()
        except Exception:
            pass


if __name__ == "__main__":
    main()
