// Datenhaltung (SQLite, in Node.js eingebaut: node:sqlite ab Node 22.13). Eine Datei: data/ranked.db
// Alles, was der Bot über Neustarts behalten muss, liegt hier (Verknüpfungen, Queue, Events, MMR, Rennen).
// Für eine spätere Webseite: exportPublic() schreibt Rangliste + letzte Events als JSON.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

class Store {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS links (mac TEXT PRIMARY KEY, discord_id TEXT NOT NULL, name TEXT, linked_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_links_user ON links(discord_id);
CREATE TABLE IF NOT EXISTS link_codes (code TEXT PRIMARY KEY, discord_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS players (discord_id TEXT PRIMARY KEY, name TEXT, mmr INTEGER, events INTEGER DEFAULT 0,
  wins INTEGER DEFAULT 0, peak INTEGER, updated INTEGER);
CREATE TABLE IF NOT EXISTS queue (discord_id TEXT PRIMARY KEY, name TEXT, can_host INTEGER DEFAULT 0, joined_at INTEGER);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, rc TEXT UNIQUE, num INTEGER, channel_id TEXT,
  status TEXT, data TEXT NOT NULL, created INTEGER, finished INTEGER);
CREATE TABLE IF NOT EXISTS mmr_history (event_id INTEGER, discord_id TEXT, before INTEGER, after INTEGER, delta INTEGER,
  place INTEGER, at INTEGER, PRIMARY KEY (event_id, discord_id));
CREATE TABLE IF NOT EXISTS races (id TEXT PRIMARY KEY, event_id INTEGER, track INTEGER, variant INTEGER, laps INTEGER,
  played_at INTEGER, server TEXT);
CREATE TABLE IF NOT EXISTS results (race_id TEXT, mac TEXT, discord_id TEXT, name TEXT, place INTEGER, time_cs INTEGER,
  best_cs INTEGER, dnf INTEGER, PRIMARY KEY (race_id, mac));
CREATE INDEX IF NOT EXISTS idx_results_user ON results(discord_id);
CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, at INTEGER);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS penalties (id INTEGER PRIMARY KEY AUTOINCREMENT, discord_id TEXT, amount INTEGER, reason TEXT,
  by_id TEXT, before INTEGER, after INTEGER, at INTEGER);
`);
    // ältere Datenbanken: Queue-Spalten für Erinnerung/Timeout nachrüsten
    for (const col of ['active_at INTEGER', 'reminded INTEGER DEFAULT 0']) {
      try { this.db.exec(`ALTER TABLE queue ADD COLUMN ${col}`); } catch { /* gibt es schon */ }
    }
  }
  q(sql) { return this.db.prepare(sql); }

  getMeta(k) { return this.q('SELECT value FROM meta WHERE key=?').get(k)?.value ?? null; }
  setMeta(k, v) { this.q('INSERT OR REPLACE INTO meta VALUES (?,?)').run(k, String(v)); }

  // ---- Verknüpfung Launcher (MAC) <-> Discord ----
  newLinkCode(discordId, minutes = 10) {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';          // ohne 0/O/1/I
    let code;
    do { code = Array.from({ length: 6 }, () => A[Math.floor(Math.random() * A.length)]).join(''); }
    while (this.q('SELECT 1 FROM link_codes WHERE code=?').get(code));
    this.q('DELETE FROM link_codes WHERE discord_id=? OR expires<?').run(discordId, Date.now());
    this.q('INSERT INTO link_codes VALUES (?,?,?)').run(code, discordId, Date.now() + minutes * 60000);
    return code;
  }
  useLinkCode(code, mac, name) {
    const row = this.q('SELECT * FROM link_codes WHERE code=?').get(code);
    if (!row || row.expires < Date.now()) return null;
    this.q('DELETE FROM link_codes WHERE code=?').run(code);
    this.q('INSERT OR REPLACE INTO links VALUES (?,?,?,?)').run(mac, row.discord_id, name || null, Date.now());
    return row.discord_id;
  }
  macsOf(discordId) { return this.q('SELECT mac FROM links WHERE discord_id=?').all(discordId).map((r) => r.mac); }
  userOfMac(mac) { return this.q('SELECT discord_id FROM links WHERE mac=?').get(mac)?.discord_id ?? null; }
  unlink(discordId) { return Number(this.q('DELETE FROM links WHERE discord_id=?').run(discordId).changes); }

  // ---- Spieler / MMR ----
  player(id) { return this.q('SELECT * FROM players WHERE discord_id=?').get(id) || null; }
  ensurePlayer(id, name, start) {
    this.q('INSERT OR IGNORE INTO players (discord_id,name,mmr,events,wins,peak,updated) VALUES (?,?,?,0,0,?,?)')
      .run(id, name, start, start, Date.now());
    if (name) this.q('UPDATE players SET name=? WHERE discord_id=?').run(name, id);
    return this.player(id);
  }
  applyMmr(eventId, changes, places, winners) {
    this.db.exec('BEGIN');
    try {
      for (const [id, c] of Object.entries(changes)) {
        this.q(`UPDATE players SET mmr=?, events=events+1, wins=wins+?, peak=MAX(COALESCE(peak,0),?), updated=? WHERE discord_id=?`)
          .run(c.after, winners.includes(id) ? 1 : 0, c.after, Date.now(), id);
        this.q('INSERT OR REPLACE INTO mmr_history VALUES (?,?,?,?,?,?,?)')
          .run(eventId, id, c.before, c.after, c.delta, places[id] ?? null, Date.now());
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  leaderboard(limit = 20, minEvents = 1) {
    return this.q('SELECT * FROM players WHERE events>=? ORDER BY mmr DESC, events DESC LIMIT ?').all(minEvents, limit);
  }
  history(id, limit = 10) {
    return this.q('SELECT h.*, e.num FROM mmr_history h LEFT JOIN events e ON e.id=h.event_id WHERE discord_id=? ORDER BY at DESC LIMIT ?').all(id, limit);
  }

  // ---- Queue ----
  queue() { return this.q('SELECT * FROM queue ORDER BY joined_at').all(); }
  queueAdd(id, name, canHost) {
    const ex = this.q('SELECT * FROM queue WHERE discord_id=?').get(id);
    if (ex) {      // erneutes /c bzw. /ch: Platz bleibt, Timeout beginnt von vorn
      this.q('UPDATE queue SET can_host=MAX(can_host,?), name=?, active_at=?, reminded=0 WHERE discord_id=?').run(canHost ? 1 : 0, name, Date.now(), id);
      return false;
    }
    this.q('INSERT INTO queue (discord_id, name, can_host, joined_at, active_at, reminded) VALUES (?,?,?,?,?,0)').run(id, name, canHost ? 1 : 0, Date.now(), Date.now());
    return true;
  }
  queueRemove(id) { return Number(this.q('DELETE FROM queue WHERE discord_id=?').run(id).changes) > 0; }
  queueClear() { this.q('DELETE FROM queue').run(); }
  queueExpire(olderThan) { return this.q('DELETE FROM queue WHERE COALESCE(active_at, joined_at)<? RETURNING discord_id').all(olderThan).map((r) => r.discord_id); }
  /** Spieler, die seit `olderThan` nichts getan haben und noch nicht erinnert wurden (werden als erinnert markiert) */
  queueRemind(olderThan) {
    return this.q('UPDATE queue SET reminded=1 WHERE reminded=0 AND COALESCE(active_at, joined_at)<? RETURNING discord_id').all(olderThan).map((r) => r.discord_id);
  }
  queueTouch(id) { return Number(this.q('UPDATE queue SET active_at=?, reminded=0 WHERE discord_id=?').run(Date.now(), id).changes) > 0; }

  // ---- Strafen ----
  penalize(id, name, amount, reason, by, start, floor = 0) {
    const p = this.ensurePlayer(id, name, start);
    const after = Math.max(floor, p.mmr - amount);
    this.q('UPDATE players SET mmr=?, updated=? WHERE discord_id=?').run(after, Date.now(), id);
    this.q('INSERT INTO penalties (discord_id, amount, reason, by_id, before, after, at) VALUES (?,?,?,?,?,?,?)')
      .run(id, amount, reason || null, by || null, p.mmr, after, Date.now());
    return { before: p.mmr, after };
  }
  penalties(id, limit = 5) { return this.q('SELECT * FROM penalties WHERE discord_id=? ORDER BY id DESC LIMIT ?').all(id, limit); }

  // ---- Events ----
  createEvent(ev) {
    const r = this.q('INSERT INTO events (rc,num,channel_id,status,data,created) VALUES (?,?,?,?,?,?)')
      .run(ev.rc, ev.num, ev.channelId ?? null, ev.status, JSON.stringify(ev), Date.now());
    ev.id = Number(r.lastInsertRowid);
    this.saveEvent(ev);
    return ev;
  }
  saveEvent(ev) {
    this.q('UPDATE events SET rc=?, num=?, channel_id=?, status=?, data=?, finished=? WHERE id=?')
      .run(ev.rc, ev.num, ev.channelId ?? null, ev.status, JSON.stringify(ev), ev.finishedAt ?? null, ev.id);
  }
  activeEvents() {
    return this.q("SELECT data FROM events WHERE status NOT IN ('done','cancelled') ORDER BY id").all().map((r) => JSON.parse(r.data));
  }
  eventByRc(rc) { const r = this.q('SELECT data FROM events WHERE rc=?').get(rc); return r ? JSON.parse(r.data) : null; }
  eventByChannel(ch) {
    const r = this.q("SELECT data FROM events WHERE channel_id=? ORDER BY id DESC LIMIT 1").get(ch); return r ? JSON.parse(r.data) : null;
  }
  usedNums() { return this.q("SELECT num FROM events WHERE channel_id IS NOT NULL OR status NOT IN ('done','cancelled')").all().map((r) => r.num); }

  // ---- Rennen (für Statistik) ----
  saveRace(race, eventId, byMac) {
    const r = this.q('INSERT OR IGNORE INTO races VALUES (?,?,?,?,?,?,?)')
      .run(race.id, eventId, race.track ?? null, race.variant ?? null, race.laps ?? null, Date.now(), race.server ?? null);
    if (Number(r.changes) === 0) return false;
    for (const p of race.players || []) {
      const mac = String(p.mac || '').toUpperCase();
      this.q('INSERT OR IGNORE INTO results VALUES (?,?,?,?,?,?,?,?)').run(race.id, mac, byMac[mac] ?? this.userOfMac(mac),
        p.name || null, p.place ?? null, p.time_cs ?? null, p.best_cs ?? null, p.dnf ? 1 : 0);
    }
    return true;
  }
  isSeen(id) { return !!this.q('SELECT 1 FROM seen WHERE id=?').get(id); }
  markSeen(id) {
    this.q('INSERT OR IGNORE INTO seen VALUES (?,?)').run(id, Date.now());
    this.q('DELETE FROM seen WHERE at<?').run(Date.now() - 7 * 86400000);
  }

  // ---- Statistik ----
  playerStats(id) {
    const r = this.q(`SELECT COUNT(*) AS races, SUM(place=1 AND dnf=0) AS wins, ROUND(AVG(CASE WHEN dnf=0 THEN place END),2) AS avg_place,
      SUM(dnf) AS dnfs FROM results WHERE discord_id=?`).get(id);
    const best = this.q(`SELECT r.track, MIN(x.best_cs) AS best FROM results x JOIN races r ON r.id=x.race_id
      WHERE x.discord_id=? AND x.best_cs IS NOT NULL GROUP BY r.track ORDER BY r.track`).all(id);
    return { ...r, best };
  }
  /** Bestzeiten einer Strecke; variant null = alle Varianten (Strecken ohne Varianten) */
  trackRecords(track, variant = null, limit = 5) {
    const v = variant == null ? '' : ' AND r.variant=?';
    const args = variant == null ? [track] : [track, variant];
    return {
      lap: this.q(`SELECT x.discord_id, MAX(x.name) AS name, MIN(x.best_cs) AS cs FROM results x JOIN races r ON r.id=x.race_id
        WHERE r.track=?${v} AND x.best_cs IS NOT NULL AND x.best_cs < 599999 GROUP BY COALESCE(x.discord_id, x.mac) ORDER BY cs LIMIT ?`).all(...args, limit),
      count: this.q(`SELECT COUNT(*) AS n FROM races r WHERE r.track=?${v}`).get(...args).n,
    };
  }
  /** Ergebnis eines Rennens wie vom Server gemeldet (Zeiten), sortiert nach Platz */
  raceResults(raceId) {
    return this.q('SELECT * FROM results WHERE race_id=? ORDER BY dnf, place').all(raceId);
  }
  headToHead(a, b) {
    const rows = this.q(`SELECT x.place AS pa, x.dnf AS da, y.place AS pb, y.dnf AS db FROM results x JOIN results y
      ON x.race_id=y.race_id WHERE x.discord_id=? AND y.discord_id=?`).all(a, b);
    const ahead = (p, d, q, e) => !d && (e || p < q);
    return { races: rows.length, a: rows.filter((r) => ahead(r.pa, r.da, r.pb, r.db)).length,
      b: rows.filter((r) => ahead(r.pb, r.db, r.pa, r.da)).length };
  }

  /** /reseteverything: Backup, dann alle Spieler, Events, Rennen und Statistik löschen (Verknüpfungen optional).
   *  Gibt die betroffenen Discord-IDs zurück (für Rollen) und die Backup-Datei. */
  resetAll(dir, { links = false } = {}) {
    const ids = new Set([...this.q('SELECT discord_id FROM players').all().map((r) => r.discord_id),
      ...this.q('SELECT DISTINCT discord_id FROM links').all().map((r) => r.discord_id)]);
    const backup = path.join(dir, `ranked-before-reset-${new Date().toISOString().slice(0, 23).replace(/[:T.]/g, '-')}.db`);
    this.db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
    this.db.exec('BEGIN');
    try {
      for (const t of ['players', 'mmr_history', 'results', 'races', 'events', 'queue', 'link_codes', 'penalties']) this.db.exec(`DELETE FROM ${t}`);
      if (links) this.db.exec('DELETE FROM links');
      this.db.exec("DELETE FROM sqlite_sequence WHERE name='events'");
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return { ids: [...ids], backup };
  }
  allPlayerIds() { return this.q('SELECT discord_id FROM players').all().map((r) => r.discord_id); }
  linkedIds() { return this.q('SELECT DISTINCT discord_id FROM links').all().map((r) => r.discord_id); }
  openLobbyChannels() { return this.q('SELECT channel_id FROM events WHERE channel_id IS NOT NULL').all().map((r) => r.channel_id); }

  /** JSON für eine spätere Ranglisten-Webseite (wird nach jedem Event geschrieben). */
  exportPublic(file, ranks) {
    if (!file) return;
    const { rankName } = require('./mmr');
    const players = this.leaderboard(1000, 1).map((p, i) => ({ pos: i + 1, id: p.discord_id, name: p.name, mmr: p.mmr,
      rank: rankName(p.mmr, ranks), events: p.events, wins: p.wins, peak: p.peak }));
    const events = this.q("SELECT data FROM events WHERE status='done' ORDER BY id DESC LIMIT 50").all().map((r) => {
      const e = JSON.parse(r.data);
      return { id: e.id, num: e.num, format: e.format, finished: e.finishedAt, results: e.result || null };
    });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ updated: Date.now(), players, events }, null, 1));
    fs.renameSync(file + '.tmp', file);
  }
}
module.exports = { Store };
