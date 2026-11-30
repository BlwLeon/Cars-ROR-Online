// Race-O-Rama Online – Lobby & NAT-Vermittlung (Cloudflare Worker + 1 Durable Object)
//
// Sparsam mit dem Free-Kontingent (100.000 Anfragen/Tag, das Konto teilt sich das mit anderen Projekten):
//  * Hosts halten EINE WebSocket-Verbindung offen. Lebenszeichen schickt der Server als WebSocket-Protokoll-Ping
//    (zählt bei Cloudflare nicht als Anfrage; ältere Server schickten Text-"ping", das beantwortet die
//    Auto-Response ohne das Objekt zu wecken). Ein Raum verschwindet, sobald seine Verbindung abreißt.
//  * Clients fragen die Raumliste nur auf Knopfdruck ab (GET /rooms) und melden sich zum Beitreten einmal
//    (POST /join). Pro Beitritt also 2 Anfragen.
//  * Nichts wird gespeichert (kein KV/SQL-Schreiben): Raumdaten hängen an der WebSocket-Verbindung.
//
// Ablauf Beitritt (UDP Hole Punching):
//  1. Host-Server ermittelt per STUN seine öffentliche UDP-Adresse und meldet sie über den WebSocket.
//  2. Client ermittelt seine eigene per STUN und schickt sie mit POST /join {code, ip, port}.
//  3. Lobby schickt dem Host {"t":"join", ip, port} und antwortet dem Client mit der Host-Adresse.
//  4. Beide senden sich gleichzeitig UDP-Pakete -> beide Router öffnen die Verbindung.
//
// Ranked (Discord-Bot, Ordner ranked-bot/):
//  * Der Bot hält EINE WebSocket-Verbindung: GET /bot?key=<BOT_SECRET>  (Secret: npx wrangler secret put BOT_SECRET).
//  * Host-Server mit Ranked-Code melden {"t":"ranked", rc} und nach jedem Rennen {"t":"race", race}. Die Lobby
//    reicht das als Ereignis an den Bot weiter. Ist der Bot gerade nicht verbunden, wartet das Ereignis im Speicher
//    des Durable Objects, bis der Bot es bestätigt ({"t":"ack", id}).
//  * Konto-Verknüpfung: Launcher POST /link {code, mac, name} -> Bot prüft den Code -> Antwort an den Launcher.

import { DurableObject } from "cloudflare:workers";

const MAX_ROOMS = 200;
const MAX_QUEUE = 500;                 // Ereignisse für den Bot, die auf Bestätigung warten
const RC_RE = /^[A-Z0-9]{4,8}$/;
const MAC_RE = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const VERSION_RE = /^[A-Za-z0-9.\-]{1,24}$/;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
const clean = (s, max) => String(s ?? "").replace(/[^\p{L}\p{N} ._\-!?]/gu, "").slice(0, max);
const validIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split(".").every((n) => +n <= 255);
const validPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!["/host", "/rooms", "/join", "/bot", "/link"].includes(url.pathname)) {
      return new Response("Race-O-Rama Online lobby", { status: 404 });   // keine DO-Anfrage
    }
    return env.LOBBY.getByName("global").fetch(request);
  },
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.pending = new Map();          // offene /link-Anfragen: req -> resolve
  }

  bot() { return this.ctx.getWebSockets("bot")[0] || null; }

  // Ereignis an den Bot (wird gespeichert, bis der Bot es bestätigt)
  async toBot(ev) {
    ev.id = crypto.randomUUID();
    ev.at = Date.now();
    const keys = [...(await this.ctx.storage.list({ prefix: "ev:" })).keys()];
    if (keys.length >= MAX_QUEUE) await this.ctx.storage.delete(keys.slice(0, keys.length - MAX_QUEUE + 1));
    await this.ctx.storage.put(`ev:${String(ev.at).padStart(15, "0")}:${ev.id}`, ev);
    const b = this.bot();
    if (b) try { b.send(JSON.stringify(ev)); } catch {}
  }

  rooms() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (a && a.code && a.ip) out.push({ ws, a });
    }
    return out;
  }

  newCode() {
    const used = new Set(this.rooms().map((r) => r.a.code));
    for (let i = 0; i < 50; i++) {
      const c = String(Math.floor(1000 + Math.random() * 9000));
      if (!used.has(c)) return c;
    }
    return null;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const cfIp = request.headers.get("cf-connecting-ip") || "";

    if (url.pathname === "/host") {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "websocket expected" }, 426);
      if (this.ctx.getWebSockets().length >= MAX_ROOMS) return json({ error: "lobby full" }, 503);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ code: null, cfIp });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/bot") {
      if (!this.env.BOT_SECRET || url.searchParams.get("key") !== this.env.BOT_SECRET) return json({ error: "forbidden" }, 403);
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "websocket expected" }, 426);
      for (const old of this.ctx.getWebSockets("bot")) try { old.close(4000, "replaced"); } catch {}
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, ["bot"]);
      server.serializeAttachment({ bot: true });
      // Liegengebliebenes nachliefern + aktuelle Ranked-Räume melden
      const queued = await this.ctx.storage.list({ prefix: "ev:" });
      for (const ev of queued.values()) try { server.send(JSON.stringify(ev)); } catch {}
      const live = this.rooms().filter((r) => r.a.rc).map((r) => ({ rc: r.a.rc, code: r.a.code, name: r.a.name, players: r.a.players }));
      server.send(JSON.stringify({ t: "hello", rooms: live }));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/link" && request.method === "POST") {
      let b;
      try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      const code = String(b.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const mac = String(b.mac || "").toUpperCase();
      if (code.length < 4 || code.length > 8 || !MAC_RE.test(mac)) return json({ error: "bad request" }, 400);
      const bot = this.bot();
      if (!bot) return json({ error: "bot offline" }, 503);
      const req = crypto.randomUUID();
      const answer = new Promise((resolve) => {
        this.pending.set(req, resolve);
        setTimeout(() => { if (this.pending.delete(req)) resolve({ ok: false, error: "timeout" }); }, 8000);
      });
      try { bot.send(JSON.stringify({ t: "link", req, code, mac, name: clean(b.name, 10) })); }
      catch { this.pending.delete(req); return json({ error: "bot offline" }, 503); }
      const r = await answer;
      return json(r, r.ok ? 200 : (r.error === "timeout" ? 504 : 400));
    }

    if (url.pathname === "/rooms" && request.method === "GET") {
      const ver = url.searchParams.get("ver") || "";
      const list = this.rooms()
        .filter((r) => r.a.public && (!ver || r.a.ver === ver))
        .map((r) => ({ code: r.a.code, name: r.a.name, players: r.a.players, max: r.a.max, ver: r.a.ver }));
      return json({ rooms: list });
    }

    if (url.pathname === "/join" && request.method === "POST") {
      let b;
      try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      const code = String(b.code || "");
      const ip = validIp(String(b.ip || "")) ? String(b.ip) : cfIp;   // Fallback: Adresse laut Cloudflare
      const port = Number(b.port);
      if (!validIp(ip) || !validPort(port)) return json({ error: "bad address" }, 400);
      const room = this.rooms().find((r) => r.a.code === code);
      if (!room) return json({ error: "room not found" }, 404);
      if (room.a.ver && b.ver && room.a.ver !== b.ver) return json({ error: "version", host_ver: room.a.ver }, 409);
      try { room.ws.send(JSON.stringify({ t: "join", ip, port, name: clean(b.name, 10) })); }
      catch { return json({ error: "host gone" }, 410); }
      return json({ ip: room.a.ip, port: room.a.port, lan: room.a.lan || null, lport: room.a.lport || 27015, name: room.a.name });
    }

    return json({ error: "not found" }, 404);
  }

  // Nachrichten des Hosts: {"t":"host", name, ip, port, lan, players, max, ver, public}  |  {"t":"players", n}
  //                        {"t":"ranked", rc}  |  {"t":"race", race}
  // Nachrichten des Bots:  {"t":"ack", id}  |  {"t":"link_result", req, ok, user, error}
  async webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > 16384) return;
    let m;
    try { m = JSON.parse(message); } catch { return; }
    const a = ws.deserializeAttachment() || {};
    if (a.bot) {
      if (m.t === "ack" && typeof m.id === "string") {
        const keys = [...(await this.ctx.storage.list({ prefix: "ev:" })).keys()].filter((k) => k.endsWith(":" + m.id));
        if (keys.length) await this.ctx.storage.delete(keys);
      } else if (m.t === "link_result" && this.pending.has(m.req)) {
        const resolve = this.pending.get(m.req); this.pending.delete(m.req);
        resolve({ ok: !!m.ok, user: clean(m.user, 32), error: m.ok ? undefined : clean(m.error, 64) });
      }
      return;
    }
    if (m.t !== "race" && message.length > 1024) return;
    if (m.t === "ranked" && a.code) {
      const rc = String(m.rc || "").toUpperCase();
      if (!RC_RE.test(rc)) { ws.send(JSON.stringify({ t: "error", error: "bad ranked code" })); return; }
      a.rc = rc; ws.serializeAttachment(a);
      await this.toBot({ t: "room", rc, code: a.code, name: a.name });
      ws.send(JSON.stringify({ t: "ranked_ok", rc }));
      return;
    }
    if (m.t === "race" && a.rc && m.race && typeof m.race === "object") {
      await this.toBot({ t: "race", rc: a.rc, code: a.code, race: m.race });
      return;
    }
    if (m.t === "host") {
      const ip = validIp(String(m.ip || "")) ? String(m.ip) : a.cfIp;
      const port = Number(m.port);
      if (!validIp(ip) || !validPort(port)) { ws.send(JSON.stringify({ t: "error", error: "bad address" })); return; }
      if (!a.code) a.code = this.newCode();
      if (!a.code) { ws.send(JSON.stringify({ t: "error", error: "lobby full" })); return; }
      Object.assign(a, {
        ip, port,
        lan: typeof m.lan === "string" && validIp(m.lan) ? m.lan : null,
        lport: validPort(Number(m.lport)) ? Number(m.lport) : 27015,
        name: clean(m.name, 32) || "Room",
        players: Math.max(0, Math.min(4, Number(m.players) || 0)),
        max: Math.max(2, Math.min(4, Number(m.max) || 4)),
        ver: VERSION_RE.test(String(m.ver || "")) ? String(m.ver) : "",
        public: m.public !== false,
      });
      ws.serializeAttachment(a);
      ws.send(JSON.stringify({ t: "room", code: a.code, ip, port }));
    } else if (m.t === "players" && a.code) {
      a.players = Math.max(0, Math.min(4, Number(m.n) || 0));
      ws.serializeAttachment(a);
    }
  }

  async webSocketClose(ws, code, reason) {
    const a = ws.deserializeAttachment() || {};
    if (a.rc) await this.toBot({ t: "room_closed", rc: a.rc, code: a.code });
    try { ws.close(code, reason); } catch {}
  }
}
