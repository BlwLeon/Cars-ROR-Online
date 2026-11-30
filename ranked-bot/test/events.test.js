const test = require('node:test');
const assert = require('node:assert');
const { Store } = require('../src/store');
const { EventManager } = require('../src/events');
const cfg = require('../config.example.json');

function setup() {
  const store = new Store(':memory:');
  const log = [];
  let t = 1_000_000, n = 0;
  const io = {
    createLobby: async (num) => { log.push(['create', num]); return 'ch' + num; },
    send: async (ch, p) => { log.push(['send', ch, p]); return 'm' + (++n); },
    edit: async (ch, id, p) => { log.push(['edit', ch, id, p]); },
    lock: async (ch) => log.push(['lock', ch]), remove: async (ch) => log.push(['remove', ch]),
    results: async (p) => log.push(['results', p]), refreshLeaderboard: async () => log.push(['lb']),
  };
  let r = 0.3;
  const em = new EventManager({ store, io, cfg, rng: () => r, now: () => t });
  const players = ['a', 'b', 'c', 'd'].map((id, i) => ({ discord_id: id, name: id.toUpperCase(), can_host: i === 1 }));
  players.forEach((p, i) => store.q('INSERT INTO links VALUES (?,?,?,?)').run(`AA:00:00:00:00:0${i + 1}`, p.discord_id, p.name, 0));
  return { store, io, em, log, players, adv: (ms) => { t += ms; }, setR: (v) => { r = v; } };
}
const race = (id, order, pl) => ({ id, track: pl ? pl.track : 2, variant: pl ? pl.variant : 0, laps: 3,
  players: order.map((who, i) => ({ mac: `AA:00:00:00:00:0${'abcd'.indexOf(who) + 1}`, name: who, place: i + 1, dnf: false })) });

test('kompletter Ablauf FFA: Vote, Host, Raum, 8 Rennen, Korrektur, Wertung', async () => {
  const { store, em, log, players, adv } = setup();
  const ev = await em.create(players);
  assert.strictEqual(ev.status, 'voting');
  assert.strictEqual((await em.vote(ev.id, 'x', 'FFA')).ok, false);
  for (const id of ['a', 'b', 'c']) await em.vote(ev.id, id, 'FFA');
  await em.vote(ev.id, 'd', '2v2');
  let e = store.eventByRc(ev.rc);
  assert.strictEqual(e.format, 'FFA'); assert.strictEqual(e.status, 'trackvote'); assert.strictEqual(e.packages.length, 4);
  for (const pk of e.packages) {
    assert.strictEqual(pk.length, 8);
    assert.strictEqual(pk.filter((x) => x.glitch).length, 4);
    for (let k = 1; k < 8; k++) assert.notStrictEqual(pk[k].track, pk[k - 1].track, 'nie dieselbe Strecke direkt hintereinander');
  }
  assert.ok((await em.setRaceCount(store.eventByRc(ev.rc), 3)).ok);       // während der Paketwahl: neu auslosen
  assert.ok(store.eventByRc(ev.rc).packages.every((pk) => pk.length === 3));
  assert.ok((await em.setRaceCount(store.eventByRc(ev.rc), 8)).ok);
  for (const [id, n] of [['a', 2], ['b', 2], ['c', 1], ['d', 0]]) await em.votePackage(ev.id, id, n);
  e = store.eventByRc(ev.rc);
  assert.strictEqual(e.pkgChosen, 2); assert.deepStrictEqual(e.plan, e.packages[2]);
  assert.strictEqual(e.host, 'b'); assert.strictEqual(e.status, 'hosting');
  await em.onRoom({ rc: ev.rc, code: '4821' });
  assert.strictEqual(store.eventByRc(ev.rc).status, 'running');
  const wrong = e.plan[0].track === 9 ? 2 : 9;
  assert.strictEqual(await em.onRace({ rc: ev.rc, race: { ...race('rx', ['a', 'b', 'c', 'd']), track: wrong, variant: null } }), null, 'falsche Strecke');
  for (let i = 0; i < 8; i++) await em.onRace({ rc: ev.rc, race: race('r' + i, i === 3 ? ['b', 'a', 'c'] : ['a', 'b', 'c', 'd'], e.plan[i]) });
  await em.onRace({ rc: ev.rc, race: race('r0', ['d', 'c', 'b', 'a'], e.plan[0]) });          // doppelt -> ignoriert
  e = store.eventByRc(ev.rc);
  assert.strictEqual(e.races.length, 8); assert.strictEqual(e.status, 'confirm');
  assert.deepStrictEqual(e.races[3].missing, ['d']);
  const r = await em.editTable(e, { by: 'd', isAdmin: false, raceNo: 4, target: 'd', place: 1 });
  assert.ok(r.ok);
  e = store.eventByRc(ev.rc);
  assert.deepStrictEqual(e.races[3].ranks, { a: 3, b: 2, c: 4, d: 1 });     // d auf 1, b->2, a->3 ... (Tausch + Lücken)
  adv(10 * 60000); await em.tick();
  e = store.eventByRc(ev.rc);
  assert.strictEqual(e.status, 'done');
  assert.strictEqual(e.result[0].id, 'a');
  const sum = e.result.reduce((s, x) => s + x.delta, 0);
  assert.ok(Math.abs(sum) <= 3, 'MMR ~ Nullsumme ' + sum);
  assert.ok(store.player('a').mmr > 1000 && store.player('d').mmr < 1000);
  assert.ok(log.some((l) => l[0] === 'results'));
  adv(61 * 60000); await em.tick();
  assert.ok(log.some((l) => l[0] === 'remove' && l[1] === 'ch1'));
});

test('2v2 bei Gleichstand per Zufall, Teams nach MMR, kein Host -> /ch', async () => {
  const { store, em, players } = setup();
  players.forEach((p) => { p.can_host = false; });
  store.ensurePlayer('a', 'A', 1000); store.q("UPDATE players SET mmr=1300 WHERE discord_id='a'").run();
  store.ensurePlayer('d', 'D', 1000); store.q("UPDATE players SET mmr=700 WHERE discord_id='d'").run();
  const ev = await em.create(players);
  for (const [id, v] of [['a', 'FFA'], ['b', '2v2'], ['c', 'FFA'], ['d', '2v2']]) await em.vote(ev.id, id, v);
  let e = store.eventByRc(ev.rc);
  assert.strictEqual(e.format, 'FFA');      // rng 0.3 < 0.5 -> FFA
  const { em: em2, store: s2, players: p2, setR } = setup();
  setR(0.7);
  s2.ensurePlayer('a', 'A', 1000); s2.q("UPDATE players SET mmr=1300 WHERE discord_id='a'").run();
  s2.ensurePlayer('d', 'D', 1000); s2.q("UPDATE players SET mmr=700 WHERE discord_id='d'").run();
  p2.forEach((p) => { p.can_host = false; });
  const ev2 = await em2.create(p2);
  for (const [id, v] of [['a', 'FFA'], ['b', '2v2'], ['c', 'FFA'], ['d', '2v2']]) await em2.vote(ev2.id, id, v);
  for (const id of ['a', 'b', 'c', 'd']) await em2.votePackage(ev2.id, id, 1);
  e = s2.eventByRc(ev2.rc);
  assert.strictEqual(e.format, '2v2');
  assert.strictEqual(e.teams.a, e.teams.d);      // stärkster + schwächster zusammen
  assert.strictEqual(e.host, null);
  assert.ok((await em2.volunteerHost(e, 'c')).ok);
  assert.strictEqual(s2.eventByRc(ev2.rc).host, 'c');
});

test('Abstimmung läuft ab, fehlendes Rennen manuell nachtragen, Abbruch', async () => {
  const { store, em, players, adv } = setup();
  const ev = await em.create(players);
  await em.vote(ev.id, 'a', '2v2');
  adv(100000); await em.tick();
  let e = store.eventByRc(ev.rc);
  assert.strictEqual(e.format, '2v2'); assert.strictEqual(e.status, 'trackvote');
  adv(100000); await em.tick();                          // niemand stimmt ab -> Zufall unter allen Paketen
  e = store.eventByRc(ev.rc);
  assert.ok(e.plan && e.plan.length === 8 && e.status === 'hosting');
  await em.onRoom({ rc: ev.rc, code: '1111' });
  await em.onRace({ rc: ev.rc, race: race('x1', ['a', 'b', 'c', 'd'], e.plan[0]) });
  e = store.eventByRc(ev.rc);
  for (const [who, pl] of [['c', 1], ['a', 2], ['d', 3], ['b', 4]]) {
    const r = await em.editTable(store.eventByRc(ev.rc), { by: 'z', isAdmin: true, raceNo: 2, target: who, place: pl });
    assert.ok(r.ok, r.msg);
  }
  e = store.eventByRc(ev.rc);
  assert.strictEqual(e.races.length, 2);
  assert.deepStrictEqual(e.races[1].ranks, { a: 2, b: 4, c: 1, d: 3 });
  await em.cancel(e, 'Test');
  assert.strictEqual(store.eventByRc(ev.rc).status, 'cancelled');
  assert.strictEqual(store.player('a').events, 0);
});

test('/editraceamount: Pakete und Plan passen sich an', async () => {
  const { store, em, players } = setup();
  store.setMeta('races', 2);
  const ev = await em.create(players);
  for (const id of ['a', 'b', 'c', 'd']) await em.vote(ev.id, id, 'FFA');
  let e = store.eventByRc(ev.rc);
  assert.ok(e.packages.every((p) => p.length === 2), 'neue Lobby: Pakete mit 2 Rennen');
  assert.ok((await em.setRaceCount(e, 3)).ok);
  e = store.eventByRc(ev.rc);
  assert.ok(e.packages.every((p) => p.length === 3), 'während der Abstimmung neu erzeugt');
  for (const id of ['a', 'b', 'c', 'd']) await em.votePackage(ev.id, id, 0);
  e = store.eventByRc(ev.rc);
  assert.ok((await em.setRaceCount(e, 5)).ok);
  assert.strictEqual(store.eventByRc(ev.rc).plan.length, 5);
  assert.ok((await em.setRaceCount(store.eventByRc(ev.rc), 2)).ok);
  assert.strictEqual(store.eventByRc(ev.rc).plan.length, 2);
});

test('/dcpoints: Letzter bekommt Punkte des letzten Platzes + 2, nur einmal, nur der Letzte', async () => {
  const { store, em, players } = setup();
  const ev = await em.create(players);
  for (const id of ['a', 'b', 'c', 'd']) await em.vote(ev.id, id, 'FFA');
  for (const id of ['a', 'b', 'c', 'd']) await em.votePackage(ev.id, id, 0);
  let e = store.eventByRc(ev.rc);
  await em.onRoom({ rc: ev.rc, code: '1234' });
  await em.onRace({ rc: ev.rc, race: race('r1', ['a', 'b', 'c', 'd'], e.plan[0]) });
  e = store.eventByRc(ev.rc);
  assert.strictEqual((await em.dcPoints(e, { by: 'a', raceNo: 1, target: 'c' })).ok, false);      // 3. ist nicht Letzter
  assert.ok((await em.dcPoints(e, { by: 'a', raceNo: 1, target: 'd' })).ok);
  e = store.eventByRc(ev.rc);
  const { standings } = require('../src/scoring');
  const pts = cfg.ranked.points;
  assert.strictEqual(standings(e, pts).rows.find((r) => r.id === 'd').total, pts[3] + 2);
  assert.strictEqual((await em.dcPoints(e, { by: 'a', raceNo: 1, target: 'd' })).ok, false);      // nicht doppelt
});

test('/reseteverything: Store leert alles außer Verknüpfungen, Backup wird angelegt', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  const store = new Store(path.join(dir, 'ranked.db'));
  store.ensurePlayer('a', 'A', 1000); store.q('INSERT INTO links VALUES (?,?,?,?)').run('AA', 'a', 'A', 0);
  store.createEvent({ rc: 'X', num: 1, status: 'done', lineup: [], races: [] });
  const r = store.resetAll(dir, { links: false });
  assert.deepStrictEqual(r.ids, ['a']);
  assert.ok(fs.existsSync(r.backup));
  assert.strictEqual(store.player('a'), null);
  assert.strictEqual(store.macsOf('a').length, 1);
  store.resetAll(dir, { links: true });
  assert.strictEqual(store.macsOf('a').length, 0);
});

test('/noshow: Spieler raus, Strafe, 2v2 wird FFA, Spieler erst nach Wartezeit', async () => {
  const { store, em, players, adv } = setup();
  const ev = await em.create(players);
  for (const id of ['a', 'b']) await em.vote(ev.id, id, '2v2');
  let e = store.eventByRc(ev.rc);
  assert.strictEqual((await em.noShow(e, { by: 'a', target: 'd' })).ok, false);                 // zu früh für Spieler
  adv((cfg.ranked.noShowMinutes ?? 10) * 60000 + 1);
  assert.strictEqual((await em.noShow(store.eventByRc(ev.rc), { by: 'd', target: 'd' })).ok, false);   // nicht sich selbst
  assert.ok((await em.noShow(store.eventByRc(ev.rc), { by: 'a', target: 'd' })).ok);
  e = store.eventByRc(ev.rc);
  assert.strictEqual(e.lineup.length, 3);
  assert.strictEqual(store.player('d').mmr, cfg.mmr.start - (cfg.ranked.noShowPenalty ?? 50));
  await em.vote(e.id, 'c', '2v2');                                     // alle 3 haben abgestimmt -> Format steht
  e = store.eventByRc(ev.rc);
  assert.strictEqual(e.format, 'FFA');                                 // 2v2 geht zu dritt nicht
  assert.ok((await em.noShow(e, { by: 'x', isAdmin: true, target: 'c' })).ok);
  assert.strictEqual((await em.noShow(store.eventByRc(ev.rc), { by: 'x', isAdmin: true, target: 'b' })).ok, true);
  assert.strictEqual(store.eventByRc(ev.rc).status, 'cancelled');      // unter 2 Spielern -> Abbruch
});

test('Queue: Erinnerung einmal, erneutes /c behält den Platz und setzt den Timeout zurück', () => {
  const { store } = setup();
  store.queueAdd('a', 'A', false); store.queueAdd('b', 'B', false);
  store.q("UPDATE queue SET joined_at=joined_at-100000, active_at=active_at-100000 WHERE discord_id='a'").run();
  assert.deepStrictEqual(store.queueRemind(Date.now() - 50000), ['a']);
  assert.deepStrictEqual(store.queueRemind(Date.now() - 50000), []);
  store.queueAdd('a', 'A', false);
  assert.strictEqual(store.queue()[0].discord_id, 'a');                // Reihenfolge bleibt
  assert.deepStrictEqual(store.queueExpire(Date.now() - 50000), []);   // Timeout neu
});
