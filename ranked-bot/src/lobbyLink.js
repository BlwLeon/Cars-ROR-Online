// Verbindung zum Lobby-Worker (Cloudflare): EIN WebSocket, über den Ranked-Räume, Rennergebnisse und
// Verknüpfungs-Anfragen hereinkommen. Jedes Ereignis wird nach der Verarbeitung bestätigt (ack) – solange der Bot
// offline ist, hebt der Worker sie auf.
class LobbyLink {
  constructor({ url, secret, store, events, log = console }) {
    Object.assign(this, { url, secret, store, events, log });
    this.backoff = 2000; this.ws = null; this.connected = false; this.lastMsg = 0;
  }
  start() { this.connect(); setInterval(() => this.watchdog(), 60000).unref?.(); }
  connect() {
    const u = this.url.replace(/^http/, 'ws').replace(/\/$/, '') + '/bot?key=' + encodeURIComponent(this.secret);
    let ws;
    try { ws = new WebSocket(u); } catch (e) { this.log.warn('[lobby]', e.message); return this.retry(); }
    this.ws = ws;
    ws.onopen = () => { this.connected = true; this.backoff = 2000; this.lastMsg = Date.now(); this.log.log('[lobby] verbunden'); };
    ws.onmessage = (e) => { this.lastMsg = Date.now(); this.handle(String(e.data)).catch((err) => this.log.error('[lobby]', err)); };
    ws.onclose = (e) => { this.connected = false; if (this.ws === ws) { this.log.warn('[lobby] getrennt', e.code, e.reason || ''); this.retry(); } };
    ws.onerror = () => {};
  }
  retry() { setTimeout(() => this.connect(), this.backoff); this.backoff = Math.min(this.backoff * 2, 120000); }
  watchdog() {
    // Cloudflare schließt untätige Verbindungen nicht, aber ein halb-offener Socket fällt sonst nie auf
    if (this.ws && this.connected && Date.now() - this.lastMsg > 30 * 60000) { try { this.ws.close(); } catch {} }
  }
  send(obj) { if (this.ws && this.connected) this.ws.send(JSON.stringify(obj)); }

  async handle(text) {
    let m; try { m = JSON.parse(text); } catch { return; }
    if (m.t === 'link') {             // Launcher will verknüpfen: Code prüfen, Antwort geht an den wartenden Launcher
      const id = this.store.useLinkCode(String(m.code || ''), String(m.mac || '').toUpperCase(), m.name);
      let user = '';
      if (id) user = (await this.events.io.userName?.(id).catch(() => '')) || id;
      this.send({ t: 'link_result', req: m.req, ok: !!id, user, error: id ? undefined : 'unknown or expired code' });
      if (id) await this.events.io.notifyLinked?.(id, m.name).catch(() => {});
      return;
    }
    if (m.t === 'hello') {            // nach (Wieder-)Verbindung: laufende Ranked-Räume abgleichen
      for (const r of m.rooms || []) await this.events.serial(() => this.events.onRoom(r));
      return;
    }
    if (m.id && this.store.isSeen(m.id)) { this.send({ t: 'ack', id: m.id }); return; }
    if (m.t === 'room') await this.events.serial(() => this.events.onRoom(m));
    else if (m.t === 'room_closed') await this.events.serial(() => this.events.onRoomClosed(m));
    else if (m.t === 'race') await this.events.serial(() => this.events.onRace(m));
    if (m.id) { this.store.markSeen(m.id); this.send({ t: 'ack', id: m.id }); }
  }
}
module.exports = { LobbyLink };
