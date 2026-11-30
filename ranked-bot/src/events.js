// Ablauf eines Ranked-Events – ohne direkte Discord-Abhängigkeit (Discord-Zugriffe laufen über `io`).
//
//   Queue voll -> Lobby-Kanal + Abstimmung FFA/2v2 ('voting')
//   -> Format/Teams/Host stehen, Host bekommt den Ranked-Code ('hosting')
//   -> Server des Hosts meldet sich mit dem Code bei der Lobby (Worker) -> Raumcode wird gepostet ('running')
//   -> nach jedem Rennen: Ergebnis + Tabelle; nach N Rennen Korrekturfrist ('confirm')
//   -> Wertung: Endplatzierung, MMR, Rangliste ('done')   |   Abbruch durch Admin ('cancelled')
//
// io: { createLobby(num, lineup) -> channelId, send(ch, payload) -> messageId, edit(ch, msgId, payload),
//       lock(ch), remove(ch), results(payload), refreshLeaderboard() }
const { ranksFromRace, setRank, finalPlacement, standings } = require('./scoring');
const { computeMmr } = require('./mmr');
const R = require('./render');
const T = require('./tracks');

const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

class EventManager {
  constructor({ store, io, cfg, rng = Math.random, now = () => Date.now() }) {
    Object.assign(this, { store, io, cfg, rng, now });
    this.busy = Promise.resolve();          // Ereignisse nacheinander abarbeiten (kein Durcheinander bei gleichzeitigen Rennen)
  }
  serial(fn) { const p = this.busy.then(fn, fn); this.busy = p.catch((e) => console.error('[event]', e)); return p; }
  save(ev) { this.store.saveEvent(ev); }
  get rc() { return this.cfg.ranked; }
  /** Standard-Rennanzahl für neue Lobbys (per /editraceamount änderbar, sonst config.json) */
  defaultRaces() { return Number(this.store.getMeta('races')) || this.rc.races; }
  total(ev) { return ev.numRaces || this.rc.races; }

  newRc() {
    let rc;
    do { rc = Array.from({ length: 6 }, () => RC_ALPHABET[Math.floor(this.rng() * RC_ALPHABET.length)]).join(''); }
    while (this.store.eventByRc(rc));
    return rc;
  }
  activeFor(userId) { return this.store.activeEvents().find((e) => e.lineup.some((p) => p.id === userId)) || null; }

  // ---------------- Lobby anlegen + Abstimmung ----------------
  async create(players) {
    const used = new Set(this.store.usedNums());
    let num = 1; while (used.has(num)) num++;
    const lineup = players.map((p) => {
      const pl = this.store.ensurePlayer(p.discord_id ?? p.id, p.name, this.cfg.mmr.start);
      return { id: pl.discord_id, name: p.name, canHost: !!(p.can_host ?? p.canHost), mmr: pl.mmr };
    });
    const ev = this.store.createEvent({ rc: this.newRc(), num, status: 'voting', lineup, votes: {}, races: [], numRaces: this.defaultRaces(),
      format: null, teams: null, host: null, roomCode: null, createdAt: this.now(),
      voteDeadline: this.now() + this.rc.voteSeconds * 1000 });
    ev.channelId = await this.io.createLobby(num, lineup);
    ev.voteMsgId = await this.io.send(ev.channelId, R.voteMessage(ev, this.cfg));
    this.save(ev);
    return ev;
  }

  async vote(evId, userId, choice) {
    const ev = this.store.activeEvents().find((e) => e.id === evId);
    if (!ev || ev.status !== 'voting') return { ok: false, msg: 'Die Abstimmung ist schon vorbei.' };
    if (!ev.lineup.some((p) => p.id === userId)) return { ok: false, msg: 'Nur Spieler dieser Lobby dürfen abstimmen.' };
    if (!['FFA', '2v2'].includes(choice)) return { ok: false, msg: 'Unbekanntes Format.' };
    ev.votes[userId] = choice;
    this.save(ev);
    if (Object.keys(ev.votes).length >= ev.lineup.length) await this.resolveVote(ev);
    else await this.io.edit(ev.channelId, ev.voteMsgId, R.voteMessage(ev, this.cfg));
    return { ok: true, ev };
  }

  async resolveVote(ev) {
    if (ev.status !== 'voting') return;
    const ffa = Object.values(ev.votes).filter((v) => v === 'FFA').length;
    const tv = Object.values(ev.votes).filter((v) => v === '2v2').length;
    let random = false;
    if (ev.lineup.length !== 4) ev.format = 'FFA';                   // 2v2 geht nur zu viert
    else if (ffa === tv) { ev.format = this.rng() < 0.5 ? 'FFA' : '2v2'; random = true; }
    else ev.format = ffa > tv ? 'FFA' : '2v2';
    if (ev.format === '2v2') {
      // ausgeglichen nach MMR: Stärkster + Schwächster gegen die beiden mittleren
      const s = [...ev.lineup].sort((a, b) => b.mmr - a.mmr || (this.rng() - 0.5));
      ev.teams = { [s[0].id]: 'A', [s[3].id]: 'A', [s[1].id]: 'B', [s[2].id]: 'B' };
    }
    ev.formatRandom = random;
    await this.io.edit(ev.channelId, ev.voteMsgId, R.voteMessage({ ...ev, status: 'x' }, this.cfg));
    const pool = this.rc.trackPool || [];
    if (pool.length && (this.rc.trackPackages ?? 4) > 1) {
      // zweite Abstimmung: Streckenpakete (je nach Format andere Taktik, deshalb erst nach dem Format)
      ev.packages = T.makePackages(pool, this.total(ev), this.rc.trackPackages ?? 4,
        { maxRepeat: this.rc.maxTrackRepeat ?? 2, glitchShare: this.rc.glitchShare ?? 0.5 }, this.rng);
      ev.pkgVotes = {};
      ev.status = 'trackvote';
      ev.trackDeadline = this.now() + this.rc.voteSeconds * 1000;
      this.save(ev);
      ev.pkgMsgId = await this.io.send(ev.channelId, R.packageMessage(ev, this.cfg));
      this.save(ev);
      return;
    }
    if (pool.length) ev.plan = T.makePlan(pool, this.total(ev), { maxRepeat: this.rc.maxTrackRepeat ?? 2, glitchShare: this.rc.glitchShare ?? 0.5 }, this.rng);
    await this.startHosting(ev);
  }

  async votePackage(evId, userId, n) {
    const ev = this.store.activeEvents().find((e) => e.id === evId);
    if (!ev || ev.status !== 'trackvote') return { ok: false, msg: 'Die Abstimmung ist schon vorbei.' };
    if (!ev.lineup.some((p) => p.id === userId)) return { ok: false, msg: 'Nur Spieler dieser Lobby dürfen abstimmen.' };
    if (!(n >= 0 && n < ev.packages.length)) return { ok: false, msg: 'Unbekanntes Paket.' };
    ev.pkgVotes[userId] = n;
    this.save(ev);
    if (Object.keys(ev.pkgVotes).length >= ev.lineup.length) await this.resolvePackages(ev);
    else await this.io.edit(ev.channelId, ev.pkgMsgId, R.packageMessage(ev, this.cfg));
    return { ok: true };
  }

  async resolvePackages(ev) {
    if (ev.status !== 'trackvote') return;
    const cnt = ev.packages.map((_, i) => Object.values(ev.pkgVotes).filter((v) => v === i).length);
    const best = Math.max(...cnt);
    const top = cnt.map((c, i) => (c === best ? i : -1)).filter((i) => i >= 0);
    ev.pkgChosen = top[Math.floor(this.rng() * top.length)];
    ev.pkgRandom = top.length > 1;
    ev.plan = ev.packages[ev.pkgChosen];
    await this.io.edit(ev.channelId, ev.pkgMsgId, R.packageMessage({ ...ev, status: 'x' }, this.cfg));
    await this.startHosting(ev);
  }

  async startHosting(ev) {
    const hosts = ev.lineup.filter((p) => p.canHost);
    ev.host = hosts.length ? hosts[Math.floor(this.rng() * hosts.length)].id : null;
    ev.status = 'hosting';
    this.save(ev);
    await this.io.send(ev.channelId, R.setupMessage(ev, this.cfg, ev.formatRandom));
  }

  async volunteerHost(ev, userId) {
    if (!['hosting', 'running'].includes(ev.status)) return { ok: false, msg: 'Gerade wird kein Host gesucht.' };
    if (!ev.lineup.some((p) => p.id === userId)) return { ok: false, msg: 'Nur Spieler dieser Lobby.' };
    if (ev.host && ev.roomCode) return { ok: false, msg: 'Es gibt schon einen Host mit laufendem Raum.' };
    ev.host = userId;
    ev.lineup.find((p) => p.id === userId).canHost = true;
    this.save(ev);
    await this.io.send(ev.channelId, R.setupMessage(ev, this.cfg, false));
    return { ok: true };
  }

  // ---------------- Meldungen der Lobby (Worker) ----------------
  async onRoom({ rc, code }) {
    const ev = this.store.eventByRc(String(rc || ''));
    if (!ev || !['voting', 'trackvote', 'hosting', 'running', 'confirm'].includes(ev.status)) return;
    if (ev.roomCode === code && ev.status !== 'hosting') return;     // schon bekannt (z. B. nach Neuverbindung des Bots)
    const again = !!ev.roomCode;
    ev.roomCode = code;
    if (ev.status === 'hosting') ev.status = 'running';
    this.save(ev);
    await this.io.send(ev.channelId, { content: `${ev.lineup.map((p) => R.mention(p.id)).join(' ')}\n🟢 **Raum ${again ? 'wieder ' : ''}online – Raumcode \`${code}\`**\n` +
      'Launcher → *Server* → *Online-Räume*: Code eingeben → **Beitreten**, dann *Spielen* → **Raum beitreten**.' +
      (again ? '\nBisher gefahrene Rennen bleiben in der Tabelle.' : ''), allowedMentions: { users: ev.lineup.map((p) => p.id) } });
  }

  async onRoomClosed({ rc }) {
    const ev = this.store.eventByRc(String(rc || ''));
    if (!ev || ev.status !== 'running') return;
    await this.io.send(ev.channelId, { content: `⚠️ Der Server des Hosts ist nicht mehr bei der Lobby (Absturz/Verbindung weg?). ` +
      `${ev.host ? R.mention(ev.host) : 'Host'}: Server mit demselben Ranked-Code \`${ev.rc}\` neu starten – die Tabelle bleibt erhalten.` });
  }

  /** Ein Rennen vom Server des Hosts. Gibt das Event zurück, wenn es gezählt wurde. */
  async onRace({ rc, race }) {
    const ev = this.store.eventByRc(String(rc || ''));
    if (!ev || !race || !Array.isArray(race.players)) return null;
    const byMac = {};
    for (const p of ev.lineup) for (const mac of this.store.macsOf(p.id)) byMac[mac] = p.id;
    this.store.saveRace(race, ev.id, byMac);
    if (ev.status !== 'running' && ev.status !== 'hosting') return null;
    if (ev.races.some((r) => r.raceId === race.id) || ev.races.length >= this.total(ev)) return null;
    const want = ev.plan?.[ev.races.length];
    if (want && this.rc.enforceTracks !== false && !T.matchesPlan(race, want)) {
      await this.io.send(ev.channelId, { content: `⚠️ **Falsche Strecke** – gefahren wurde ${R.trackName(race)}, laut Plan ist Rennen ` +
        `${ev.races.length + 1} aber **${T.label(want)}**. Das Rennen wird nicht gewertet, bitte die richtige Strecke fahren.` +
        `${ev.host ? ` (${R.mention(ev.host)})` : ''}`, allowedMentions: { users: ev.host ? [ev.host] : [] } });
      return null;
    }
    const res = ranksFromRace(race, byMac, ev.lineup.map((p) => p.id));
    if (res.counted < Math.min(2, ev.lineup.length)) {             // z. B. Testrunde mit Fremden
      await this.io.send(ev.channelId, { content: `ℹ️ Ein Rennen auf dem Server wurde nicht gewertet – weniger als 2 verknüpfte Spieler dieser Lobby dabei.` });
      return null;
    }
    ev.status = 'running';
    ev.races.push({ raceId: race.id, track: race.track, variant: race.variant, laps: race.laps, ranks: res.ranks,
      missing: res.missing, dnf: res.dnf, unknown: res.unknown, at: this.now() });
    await this.afterRaceChange(ev, ev.races.length - 1);
    return ev;
  }

  async afterRaceChange(ev, idx) {
    if (idx != null) await this.io.send(ev.channelId, { embeds: [R.raceEmbed(ev, this.cfg, idx)] });
    // Tabelle als neue Nachricht (bleibt unten im Kanal sichtbar); die alte wird zum Verlauf
    ev.tableMsgId = await this.io.send(ev.channelId, { embeds: [R.tableEmbed(ev, this.cfg)] });
    const next = ev.plan?.[ev.races.length];
    if (next && ev.races.length < this.total(ev)) {
      await this.io.send(ev.channelId, { content: `➡️ **Nächstes Rennen (${ev.races.length + 1}/${this.total(ev)}): ${T.label(next)}**` });
    }
    if (ev.races.length >= this.total(ev) && ev.status === 'running') {
      ev.status = 'confirm';
      ev.confirmDeadline = this.now() + this.rc.confirmMinutes * 60000;
      await this.io.send(ev.channelId, { content: `🏁 **Das war das letzte Rennen!** Stimmt etwas in der Tabelle nicht, jetzt mit ` +
        `\`/edittable\` korrigieren. Gewertet wird <t:${Math.floor(ev.confirmDeadline / 1000)}:R>.` });
    }
    this.save(ev);
  }

  // ---------------- Korrekturen ----------------
  async editTable(ev, { by, isAdmin, raceNo, target, place }) {
    if (!['running', 'confirm', 'hosting'].includes(ev.status)) return { ok: false, msg: 'Dieses Event kann nicht mehr bearbeitet werden.' };
    if (!isAdmin && !ev.lineup.some((p) => p.id === by)) return { ok: false, msg: 'Nur Spieler dieser Lobby oder Admins.' };
    if (!ev.lineup.some((p) => p.id === target)) return { ok: false, msg: 'Dieser Spieler ist nicht in der Lobby.' };
    if (place < 0 || place > ev.lineup.length) return { ok: false, msg: `Platz 1–${ev.lineup.length}, oder 0 für DNF/nicht dabei.` };
    if (raceNo < 1 || raceNo > ev.races.length + 1 || raceNo > this.total(ev)) {
      return { ok: false, msg: `Rennen 1–${Math.min(ev.races.length + 1, this.total(ev))} (ein neues, nicht erfasstes Rennen = ${ev.races.length + 1}).` };
    }
    let added = false;
    if (raceNo === ev.races.length + 1) {     // Rennen wurde nicht erfasst (Server-Absturz o. ä.) -> manuell anlegen
      const pl = ev.plan?.[ev.races.length];
      ev.races.push({ raceId: `manual-${this.now()}`, track: pl?.track ?? null, variant: pl?.variant ?? null, ranks: Object.fromEntries(ev.lineup.map((p) => [p.id, 0])),
        missing: [], unknown: [], manual: true, at: this.now() });
      added = true;
    }
    const race = ev.races[raceNo - 1];
    const old = setRank(race, target, place);
    (ev.edits ||= []).push({ by, raceNo, target, from: old, to: place, at: this.now() });
    if (ev.status === 'confirm') ev.confirmDeadline = Math.max(ev.confirmDeadline, this.now() + 2 * 60000);
    const name = ev.lineup.find((p) => p.id === target).name;
    await this.io.send(ev.channelId, { content: `✏️ ${R.mention(by)} hat Rennen ${raceNo}${added ? ' (neu angelegt)' : ''} geändert: ` +
      `**${name}** ${old || 'DNF'} → **${place || 'DNF'}**.`, allowedMentions: { users: [] } });
    if (ev.status === 'running' || ev.status === 'hosting') ev.status = 'running';
    await this.afterRaceChange(ev, raceNo - 1);
    return { ok: true };
  }

  async setRaceCount(ev, n) {
    if (!['voting', 'trackvote', 'hosting', 'running', 'confirm'].includes(ev.status)) return { ok: false, msg: 'Dieses Event ist schon beendet.' };
    if (n < Math.max(1, ev.races.length)) return { ok: false, msg: `Es wurden schon ${ev.races.length} Rennen gefahren.` };
    ev.numRaces = n;
    const opts = { maxRepeat: this.rc.maxTrackRepeat ?? 2, glitchShare: this.rc.glitchShare ?? 0.5 };
    const pool = this.rc.trackPool || [];
    if (ev.status === 'trackvote') {
      // Abstimmung läuft: Pakete neu erzeugen (Stimmen zurücksetzen – die Pakete sind ja andere)
      ev.packages = T.makePackages(pool, n, ev.packages.length, opts, this.rng);
      ev.pkgVotes = {};
      ev.trackDeadline = this.now() + this.rc.voteSeconds * 1000;
      this.save(ev);
      await this.io.edit(ev.channelId, ev.pkgMsgId, R.packageMessage(ev, this.cfg));
      await this.io.send(ev.channelId, { content: `🔢 Jetzt **${n} Rennen** – die Pakete wurden neu erzeugt, bitte nochmal abstimmen.` });
      return { ok: true };
    }
    if (ev.plan) {           // Plan anpassen: kürzen bzw. verlängern (fehlende Rennen ausgewogen neu gelost)
      if (ev.plan.length > n) ev.plan = ev.plan.slice(0, n);
      else if (pool.length) ev.plan = ev.plan.concat(T.makePlan(pool, n - ev.plan.length, opts, this.rng));
      if (['hosting', 'running'].includes(ev.status) && ev.races.length < n) {
        await this.io.send(ev.channelId, { content: '🗺️ **Neuer Streckenplan**\n' + ev.plan.map((e, i) =>
          `${i < ev.races.length ? '~~' : ''}\`${String(i + 1).padStart(2)}\` ${T.label(e)}${i < ev.races.length ? '~~' : ''}`).join('\n') });
      }
    }
    if (ev.status === 'confirm' && ev.races.length < n) { ev.status = 'running'; ev.confirmDeadline = null; }
    this.save(ev);
    if (ev.races.length >= n && ev.status === 'running') await this.afterRaceChange(ev, null);
    return { ok: true };
  }

  // ---------------- Abschluss ----------------
  async finalize(ev) {
    if (['done', 'cancelled'].includes(ev.status)) return;
    if (!ev.races.length) return this.cancel(ev, 'ohne gewertete Rennen');
    const pts = this.rc.points;
    const units = finalPlacement(ev, pts);
    const players = Object.fromEntries(ev.lineup.map((p) => [p.id, this.store.player(p.id)]));
    const maxDiff = (pts[0] - (pts[ev.lineup.length - 1] ?? 0)) * ev.races.length * (ev.teams ? 2 : 1);
    const changes = computeMmr(units, players, this.cfg.mmr, maxDiff);
    const { rows } = standings(ev, pts);
    const placeOf = {};
    for (const u of units) for (const id of u.ids) placeOf[id] = u.place;
    const winners = units.filter((u) => u.place === 1).flatMap((u) => u.ids);
    this.store.applyMmr(ev.id, changes, placeOf, winners);
    ev.result = rows.map((r) => ({ id: r.id, name: r.name, team: r.team, total: r.total, place: placeOf[r.id], ...changes[r.id] }))
      .sort((a, b) => a.place - b.place || b.total - a.total);
    ev.status = 'done';
    ev.finishedAt = this.now();
    ev.deleteAt = this.now() + this.rc.deleteLobbyAfterMinutes * 60000;
    this.save(ev);
    const fin = { embeds: [R.finalEmbed(ev, this.cfg), R.tableEmbed(ev, this.cfg)] };
    await this.io.send(ev.channelId, { content: `✅ **Gewertet!** Der Kanal wird <t:${Math.floor(ev.deleteAt / 1000)}:R> gelöscht.`, ...fin });
    await this.io.results(fin);
    await this.io.lock(ev.channelId);
    await this.io.refreshLeaderboard();
  }

  async cancel(ev, why = '', deleteAfterMin = null) {
    if (['done', 'cancelled'].includes(ev.status)) return;
    ev.status = 'cancelled';
    ev.finishedAt = this.now();
    ev.deleteAt = this.now() + (deleteAfterMin ?? Math.min(10, this.rc.deleteLobbyAfterMinutes)) * 60000;
    this.save(ev);
    await this.io.send(ev.channelId, { content: `🛑 **Event abgebrochen**${why ? ` (${why})` : ''} – es wird nichts gewertet. ` +
      `Der Kanal wird <t:${Math.floor(ev.deleteAt / 1000)}:R> gelöscht.` });
    await this.io.lock(ev.channelId);
  }

  /** Regelmäßig aufrufen (Abstimmungs-/Korrekturfrist, Kanäle aufräumen). */
  async tick() {
    const t = this.now();
    for (const ev of this.store.activeEvents()) {
      if (ev.status === 'voting' && t >= ev.voteDeadline) await this.resolveVote(ev);
      else if (ev.status === 'trackvote' && t >= ev.trackDeadline) await this.resolvePackages(ev);
      else if (ev.status === 'confirm' && t >= ev.confirmDeadline) await this.finalize(ev);
    }
    for (const row of this.store.q("SELECT data FROM events WHERE status IN ('done','cancelled') AND channel_id IS NOT NULL").all()) {
      const ev = JSON.parse(row.data);
      if (ev.deleteAt != null && t >= ev.deleteAt) {
        await this.io.remove(ev.channelId).catch(() => {});
        ev.channelId = null; this.save(ev);
      }
    }
  }
}

module.exports = { EventManager };
