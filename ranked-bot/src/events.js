// Flow of a ranked event – no direct Discord dependency (Discord access goes through `io`).
//
//   queue full -> lobby channel + FFA/2v2 vote ('voting') -> track package vote ('trackvote')
//   -> format/teams/host decided, host gets the ranked code ('hosting')
//   -> host's server registers with the code at the lobby worker -> room code is posted ('running')
//   -> after every race: result + table; after N races a correction window ('confirm')
//   -> rating: final placement, MMR, leaderboard ('done')   |   cancelled by an admin ('cancelled')
//
// io: { createLobby(num, lineup) -> channelId, send(ch, payload) -> messageId, edit(ch, msgId, payload),
//       lock(ch), remove(ch), results(payload), refreshLeaderboard() }
const { ranksFromRace, setRank, finalPlacement, standings, pointsFor } = require('./scoring');
const { computeMmr } = require('./mmr');
const R = require('./render');
const T = require('./tracks');

const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

class EventManager {
  constructor({ store, io, cfg, rng = Math.random, now = () => Date.now() }) {
    Object.assign(this, { store, io, cfg, rng, now });
    this.busy = Promise.resolve();          // process events one after another
  }
  serial(fn) { const p = this.busy.then(fn, fn); this.busy = p.catch((e) => console.error('[event]', e)); return p; }
  /** Langsame Discord-Aufräumarbeiten (Kanal sperren, Rangliste) NICHT in der Warteschlange abwarten –
   *  sonst blockiert ein Discord-Rate-Limit alle anderen Befehle (/submit hing, danach /forcestart usw.). */
  bg(label, fn) { Promise.resolve().then(fn).catch((e) => console.error(`[${label}]`, e?.message ?? e)); }
  save(ev) { this.store.saveEvent(ev); }
  get rc() { return this.cfg.ranked; }
  /** default race count for new lobbies (/editraceamount, otherwise config.json) */
  defaultRaces() { return Number(this.store.getMeta('races')) || this.rc.races; }
  total(ev) { return ev.numRaces || this.rc.races; }

  newRc() {
    let rc;
    do { rc = Array.from({ length: 6 }, () => RC_ALPHABET[Math.floor(this.rng() * RC_ALPHABET.length)]).join(''); }
    while (this.store.eventByRc(rc));
    return rc;
  }
  activeFor(userId) { return this.store.activeEvents().find((e) => e.lineup.some((p) => p.id === userId)) || null; }

  // ---------------- create lobby + vote ----------------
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
    if (!ev || ev.status !== 'voting') return { ok: false, msg: 'The vote is already over.' };
    if (!ev.lineup.some((p) => p.id === userId)) return { ok: false, msg: 'Only players of this lobby can vote.' };
    if (!['FFA', '2v2'].includes(choice)) return { ok: false, msg: 'Unknown format.' };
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
    if (ev.lineup.length !== 4) ev.format = 'FFA';                   // 2v2 needs exactly four
    else if (ffa === tv) { ev.format = this.rng() < 0.5 ? 'FFA' : '2v2'; random = true; }
    else ev.format = ffa > tv ? 'FFA' : '2v2';
    if (ev.format === '2v2') {
      // balanced by MMR: strongest + weakest vs. the two in the middle
      const s = [...ev.lineup].sort((a, b) => b.mmr - a.mmr || (this.rng() - 0.5));
      ev.teams = { [s[0].id]: 'A', [s[3].id]: 'A', [s[1].id]: 'B', [s[2].id]: 'B' };
    }
    ev.formatRandom = random;
    await this.io.edit(ev.channelId, ev.voteMsgId, R.voteMessage({ ...ev, status: 'x' }, this.cfg));
    const pool = this.rc.trackPool || [];
    if (pool.length && (this.rc.trackPackages ?? 4) > 1) {
      // second vote: track packages (strategy depends on the format, so it comes after it)
      ev.packages = T.makePackages(pool, this.total(ev), this.rc.trackPackages ?? 4,
        { maxRepeat: this.rc.maxTrackRepeat ?? 1, glitchShare: this.rc.glitchShare ?? 0.5, format: ev.format }, this.rng);
      ev.pkgVotes = {};
      ev.status = 'trackvote';
      ev.trackDeadline = this.now() + this.rc.voteSeconds * 1000;
      this.save(ev);
      ev.pkgMsgId = await this.io.send(ev.channelId, R.packageMessage(ev, this.cfg));
      this.save(ev);
      return;
    }
    if (pool.length) ev.plan = T.makePlan(pool, this.total(ev), { maxRepeat: this.rc.maxTrackRepeat ?? 1, glitchShare: this.rc.glitchShare ?? 0.5, format: ev.format }, this.rng);
    await this.startHosting(ev);
  }

  async votePackage(evId, userId, n) {
    const ev = this.store.activeEvents().find((e) => e.id === evId);
    if (!ev || ev.status !== 'trackvote') return { ok: false, msg: 'The vote is already over.' };
    if (!ev.lineup.some((p) => p.id === userId)) return { ok: false, msg: 'Only players of this lobby can vote.' };
    if (!(n >= 0 && n < ev.packages.length)) return { ok: false, msg: 'Unknown package.' };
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
    if (!['hosting', 'running'].includes(ev.status)) return { ok: false, msg: 'No host is needed right now.' };
    if (!ev.lineup.some((p) => p.id === userId)) return { ok: false, msg: 'Only players of this lobby.' };
    if (ev.host && ev.roomCode) return { ok: false, msg: 'There is already a host with a running room.' };
    ev.host = userId;
    ev.lineup.find((p) => p.id === userId).canHost = true;
    this.save(ev);
    await this.io.send(ev.channelId, R.setupMessage(ev, this.cfg, false));
    return { ok: true };
  }

  // ---------------- messages from the lobby worker ----------------
  async onRoom({ rc, code }) {
    const ev = this.store.eventByRc(String(rc || ''));
    if (!ev || !['voting', 'trackvote', 'hosting', 'running', 'confirm'].includes(ev.status)) return;
    if (ev.roomCode === code && ev.status !== 'hosting') return;     // already known (e.g. after the bot reconnected)
    const again = !!ev.roomCode;
    ev.roomCode = code;
    if (ev.status === 'hosting') ev.status = 'running';
    this.save(ev);
    await this.io.send(ev.channelId, { content: `${ev.lineup.map((p) => R.mention(p.id)).join(' ')}\n🟢 **Room ${again ? 'back ' : ''}online – room code \`${code}\`**\n` +
      'Launcher → *Server* → *Online rooms*: enter the code → **Join**, then *Play* → **Join a room**.' +
      (again ? '\nRaces driven so far stay in the table.' : ''), allowedMentions: { users: ev.lineup.map((p) => p.id) } });
  }

  async onRoomClosed({ rc }) {
    const ev = this.store.eventByRc(String(rc || ''));
    if (!ev || ev.status !== 'running') return;
    await this.io.send(ev.channelId, { content: `⚠️ The host's server is no longer connected to the lobby (crash / connection lost?). ` +
      `${ev.host ? R.mention(ev.host) : 'Host'}: restart the server with the same ranked code \`${ev.rc}\` – the table is kept.` });
  }

  /** A race from the host's server. Returns the event if it was counted. */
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
      await this.io.send(ev.channelId, { content: `⚠️ **Wrong track** – ${R.trackName(race)} was driven, but according to the plan race ` +
        `${ev.races.length + 1} is **${T.label(want)}**. The race is not rated, please drive the correct track.` +
        `${ev.host ? ` (${R.mention(ev.host)})` : ''}`, allowedMentions: { users: ev.host ? [ev.host] : [] } });
      return null;
    }
    const res = ranksFromRace(race, byMac, ev.lineup.map((p) => p.id));
    if (res.counted < Math.min(2, ev.lineup.length)) {             // e.g. a test round with strangers
      await this.io.send(ev.channelId, { content: `ℹ️ A race on the server was not rated – fewer than 2 linked players of this lobby took part.` });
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
    // table as a new message (stays visible at the bottom); the old one becomes history
    ev.tableMsgId = await this.io.send(ev.channelId, { embeds: [R.tableEmbed(ev, this.cfg)] });
    const next = ev.plan?.[ev.races.length];
    if (next && ev.races.length < this.total(ev)) {
      await this.io.send(ev.channelId, { content: `➡️ **Next race (${ev.races.length + 1}/${this.total(ev)}): ${T.label(next)}**` });
    }
    if (ev.races.length >= this.total(ev) && ev.status === 'running') {
      ev.status = 'confirm';
      ev.confirmDeadline = this.now() + this.rc.confirmMinutes * 60000;
      await this.io.send(ev.channelId, { content: `🏁 **That was the last race!** If something in the table is wrong, fix it now with ` +
        `\`/edittable\`. Rating happens <t:${Math.floor(ev.confirmDeadline / 1000)}:R>.` });
    }
    this.save(ev);
  }

  // ---------------- corrections ----------------
  async editTable(ev, { by, isAdmin, raceNo, target, place }) {
    if (!['running', 'confirm', 'hosting'].includes(ev.status)) return { ok: false, msg: 'This event can no longer be edited.' };
    if (!isAdmin && !ev.lineup.some((p) => p.id === by)) return { ok: false, msg: 'Only players of this lobby or admins.' };
    if (!ev.lineup.some((p) => p.id === target)) return { ok: false, msg: 'This player is not in the lobby.' };
    if (place < 0 || place > ev.lineup.length) return { ok: false, msg: `Place 1–${ev.lineup.length}, or 0 for not in the race.` };
    if (raceNo < 1 || raceNo > ev.races.length + 1 || raceNo > this.total(ev)) {
      return { ok: false, msg: `Race 1–${Math.min(ev.races.length + 1, this.total(ev))} (a new, unrecorded race = ${ev.races.length + 1}).` };
    }
    let added = false;
    if (raceNo === ev.races.length + 1) {     // race was not recorded (server crash etc.) -> create it manually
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
    await this.io.send(ev.channelId, { content: `✏️ ${R.mention(by)} changed race ${raceNo}${added ? ' (newly added)' : ''}: ` +
      `**${name}** ${old || '–'} → **${place || '–'}**.`, allowedMentions: { users: [] } });
    if (ev.status === 'running' || ev.status === 'hosting') ev.status = 'running';
    await this.afterRaceChange(ev, raceNo - 1);
    return { ok: true };
  }

  /** /noshow: Spieler ist nicht erschienen -> aus der Lobby, MMR-Strafe, Lobby läuft mit den übrigen weiter (2v2 -> FFA).
   *  Admins jederzeit vor dem ersten Rennen; Spieler der Lobby erst nach `noShowMinutes` Wartezeit. */
  async noShow(ev, { by, isAdmin, target }) {
    if (!['voting', 'trackvote', 'hosting', 'running'].includes(ev.status)) return { ok: false, msg: 'This lobby is not running.' };
    if (ev.races.length) return { ok: false, msg: 'Races have already been driven – for a disconnect use `/dcpoints`.' };
    const who = ev.lineup.find((p) => p.id === target);
    if (!who) return { ok: false, msg: 'This player is not in the lobby.' };
    if (!isAdmin) {
      if (!ev.lineup.some((p) => p.id === by)) return { ok: false, msg: 'Only players of this lobby or admins.' };
      if (by === target) return { ok: false, msg: 'You cannot report yourself.' };
      const wait = (this.rc.noShowMinutes ?? 10) * 60000, since = this.now() - (ev.createdAt || 0);
      if (since < wait) return { ok: false, msg: `Give them a bit more time – players can report a no-show <t:${Math.floor(((ev.createdAt || 0) + wait) / 1000)}:R> (admins anytime).` };
    }
    const pen = this.rc.noShowPenalty ?? 50;
    const r = this.store.penalize(target, who.name, pen, `No-show in lobby ${ev.num}`, by, this.cfg.mmr.start, this.cfg.mmr.floor ?? 0);
    ev.lineup = ev.lineup.filter((p) => p.id !== target);
    delete ev.votes?.[target]; delete ev.pkgVotes?.[target];
    if (ev.host === target) ev.host = null;
    const was2v2 = ev.format === '2v2';
    if (was2v2) {
      ev.format = 'FFA'; ev.teams = null;
      // Strecken, deren Glitch nur im 2v2 geht, sind im FFA immer No-Glitch
      const ffaOnly = new Set((this.rc.trackPool || []).filter((t) => t.noGlitchFFA).map((t) => `${t.track}:${t.variant ?? ''}`));
      const fix = (e) => { if (ffaOnly.has(`${e.track}:${e.variant ?? ''}`)) { e.glitch = false; e.noGlitch = true; } };
      (ev.packages || []).forEach((pk) => pk.forEach(fix));
      (ev.plan || []).forEach(fix);
    }
    (ev.noShows ||= []).push({ id: target, by, penalty: pen, at: this.now() });
    this.save(ev);
    this.bg('roles', () => this.io.syncRoles?.([target]));
    const head = `🚫 **${who.name}** did not show up – removed from the lobby (−${r.before - r.after} MMR).`;
    if (ev.lineup.length < 2) {
      await this.io.send(ev.channelId, { content: head });
      await this.cancel(ev, 'not enough players left');
      return { ok: true };
    }
    await this.io.send(ev.channelId, { content: `${head} The lobby continues with **${ev.lineup.length} players**` +
      `${was2v2 ? ' as **FFA** (2v2 needs four)' : ''}.` });
    if (ev.status === 'voting') {
      if (Object.keys(ev.votes).length >= ev.lineup.length) await this.resolveVote(ev);
      else await this.io.edit(ev.channelId, ev.voteMsgId, R.voteMessage(ev, this.cfg));
    } else if (ev.status === 'trackvote') {
      if (Object.keys(ev.pkgVotes).length >= ev.lineup.length) await this.resolvePackages(ev);
      else await this.io.edit(ev.channelId, ev.pkgMsgId, R.packageMessage(ev, this.cfg));
    } else if (!ev.host) {
      await this.io.send(ev.channelId, R.setupMessage(ev, this.cfg, false));     // Host fehlt -> /ch
    }
    return { ok: true };
  }

  /** /dcpoints: Spieler war im Rennen durch Verbindungsabbruch Letzter -> Punkte des letzten Platzes + dcBonus. */
  async dcPoints(ev, { by, isAdmin, raceNo, target }) {
    if (!['running', 'confirm', 'hosting'].includes(ev.status)) return { ok: false, msg: 'This event can no longer be edited.' };
    if (!isAdmin && !ev.lineup.some((p) => p.id === by)) return { ok: false, msg: 'Only players of this lobby or admins.' };
    if (!ev.lineup.some((p) => p.id === target)) return { ok: false, msg: 'This player is not in the lobby.' };
    if (raceNo < 1 || raceNo > ev.races.length) return { ok: false, msg: `Race 1–${ev.races.length}.` };
    const race = ev.races[raceNo - 1];
    const rank = race.ranks[target] ?? 0;
    const lastRank = Math.max(0, ...Object.values(race.ranks));
    if (rank !== 0 && rank !== lastRank) return { ok: false, msg: `In race ${raceNo} this player was ${rank}. – only the last place (or a player missing from the race) gets disconnect points.` };
    if (race.bonus?.[target]) return { ok: false, msg: 'Disconnect points were already given for this race.' };
    const pts = this.rc.points;
    const want = pointsFor(ev.lineup.length, pts) + (this.rc.dcBonus ?? 2);
    (race.bonus ||= {})[target] = want - pointsFor(rank, pts);
    (ev.edits ||= []).push({ by, raceNo, target, dc: race.bonus[target], at: this.now() });
    const name = ev.lineup.find((p) => p.id === target).name;
    await this.io.send(ev.channelId, { content: `🔌 ${R.mention(by)}: **${name}** gets disconnect points in race ${raceNo} → **${want}** points.`, allowedMentions: { users: [] } });
    if (ev.status === 'confirm') ev.confirmDeadline = Math.max(ev.confirmDeadline, this.now() + 2 * 60000);
    await this.afterRaceChange(ev, raceNo - 1);
    return { ok: true };
  }

  async setRaceCount(ev, n) {
    if (!['voting', 'trackvote', 'hosting', 'running', 'confirm'].includes(ev.status)) return { ok: false, msg: 'This event has already ended.' };
    if (n < Math.max(1, ev.races.length)) return { ok: false, msg: `${ev.races.length} races have already been driven.` };
    ev.numRaces = n;
    const opts = { maxRepeat: this.rc.maxTrackRepeat ?? 1, glitchShare: this.rc.glitchShare ?? 0.5, format: ev.format };
    const pool = this.rc.trackPool || [];
    if (ev.status === 'trackvote') {
      // vote running: re-roll the packages (reset votes – the packages are different now)
      ev.packages = T.makePackages(pool, n, ev.packages.length, opts, this.rng);
      ev.pkgVotes = {};
      ev.trackDeadline = this.now() + this.rc.voteSeconds * 1000;
      this.save(ev);
      await this.io.edit(ev.channelId, ev.pkgMsgId, R.packageMessage(ev, this.cfg));
      await this.io.send(ev.channelId, { content: `🔢 Now **${n} races** – the packages were re-rolled, please vote again.` });
      return { ok: true };
    }
    if (ev.plan) {           // adjust plan: shorten or extend (missing races drawn with the same rules)
      if (ev.plan.length > n) ev.plan = ev.plan.slice(0, n);
      else if (pool.length) {   // neue Rennen möglichst ohne schon geplante Varianten
        const k = (e) => `${e.track}:${e.variant ?? ''}`, used = new Set(ev.plan.map(k));
        const rest = pool.filter((p) => !used.has(k(p)));
        ev.plan = ev.plan.concat(T.makePlan(rest.length >= n - ev.plan.length ? rest : pool, n - ev.plan.length, opts, this.rng));
      }
      if (['hosting', 'running'].includes(ev.status) && ev.races.length < n) {
        await this.io.send(ev.channelId, { content: '🗺️ **New track plan**\n' + ev.plan.map((e, i) =>
          `${i < ev.races.length ? '~~' : ''}\`${String(i + 1).padStart(2)}\` ${T.label(e)}${i < ev.races.length ? '~~' : ''}`).join('\n') });
      }
    }
    if (ev.status === 'confirm' && ev.races.length < n) { ev.status = 'running'; ev.confirmDeadline = null; }
    this.save(ev);
    if (ev.races.length >= n && ev.status === 'running') await this.afterRaceChange(ev, null);
    return { ok: true };
  }

  // ---------------- finish ----------------
  async finalize(ev) {
    if (['done', 'cancelled'].includes(ev.status)) return;
    if (!ev.races.length) return this.cancel(ev, 'no rated races');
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
    await this.io.send(ev.channelId, { content: `✅ **Rated!** This channel will be deleted <t:${Math.floor(ev.deleteAt / 1000)}:R>.`, ...fin });
    this.bg('results', () => this.io.results(fin));
    this.bg('lock', () => this.io.lock(ev.channelId));
    this.bg('leaderboard', () => this.io.refreshLeaderboard());
    this.bg('roles', () => this.io.syncRoles?.(ev.lineup.map((p) => p.id)));
  }

  async cancel(ev, why = '', deleteAfterMin = null) {
    if (['done', 'cancelled'].includes(ev.status)) return;
    ev.status = 'cancelled';
    ev.finishedAt = this.now();
    ev.deleteAt = this.now() + (deleteAfterMin ?? Math.min(10, this.rc.deleteLobbyAfterMinutes)) * 60000;
    this.save(ev);
    await this.io.send(ev.channelId, { content: `🛑 **Event cancelled**${why ? ` (${why})` : ''} – nothing is rated. ` +
      `This channel will be deleted <t:${Math.floor(ev.deleteAt / 1000)}:R>.` });
    this.bg('lock', () => this.io.lock(ev.channelId));
  }

  /** Call regularly (vote/correction deadlines, channel cleanup). */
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
        const ch = ev.channelId;
        ev.channelId = null; this.save(ev);                 // sofort austragen, Löschen läuft im Hintergrund
        this.bg('remove', () => this.io.remove(ch));
      }
    }
  }
}

module.exports = { EventManager };
