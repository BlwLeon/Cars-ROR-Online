const test = require('node:test');
const assert = require('node:assert');
const { ranksFromRace, standings, setRank, finalPlacement } = require('../src/scoring');
const { computeMmr } = require('../src/mmr');
const P = [15, 10, 6, 3];
const lineup = [{ id: 'a', name: 'Anna' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Chris' }, { id: 'd', name: 'Dora' }];
const byMac = { 'AA:00:00:00:00:01': 'a', 'AA:00:00:00:00:02': 'b', 'AA:00:00:00:00:03': 'c', 'AA:00:00:00:00:04': 'd' };

test('Rangfolge aus Serverrennen: Ausgezählte behalten ihren Platz, Fremde zählen nicht', () => {
  const race = { players: [
    { mac: 'aa:00:00:00:00:03', place: 1 }, { mac: 'AA:00:00:00:00:01', place: 2 },
    { mac: 'FF:00:00:00:00:09', name: 'Gast', place: 3 }, { mac: 'AA:00:00:00:00:02', place: 4, dnf: true }] };
  const r = ranksFromRace(race, byMac, lineup.map((p) => p.id));
  assert.deepStrictEqual(r.ranks, { a: 2, b: 3, c: 1, d: 0 });
  assert.deepStrictEqual(r.dnf, ['b']);
  assert.deepStrictEqual(r.unknown, ['Gast']);
  assert.deepStrictEqual(r.missing, ['d']);
});

test('Tabelle FFA und 2v2', () => {
  const ev = { lineup, format: 'FFA', races: [{ ranks: { a: 1, b: 2, c: 3, d: 4 } }, { ranks: { a: 2, b: 1, c: 4, d: 0 } }] };
  const s = standings(ev, P);
  assert.deepStrictEqual(s.rows.map((r) => [r.id, r.total]), [['a', 25], ['b', 25], ['c', 9], ['d', 3]]);
  ev.format = '2v2'; ev.teams = { a: 'A', d: 'A', b: 'B', c: 'B' };
  const t = standings(ev, P).teams;
  assert.deepStrictEqual(t.map((x) => [x.team, x.total]), [['B', 34], ['A', 28]]);
});

test('edittable tauscht Plätze und schließt Lücken', () => {
  const race = { ranks: { a: 1, b: 2, c: 3, d: 4 } };
  setRank(race, 'd', 1);
  assert.deepStrictEqual(race.ranks, { a: 4, b: 2, c: 3, d: 1 });
  setRank(race, 'b', 0);
  assert.deepStrictEqual(race.ranks, { a: 3, b: 0, c: 2, d: 1 });
});

test('Endplatzierung mit Gleichstand', () => {
  const ev = { lineup, format: 'FFA', races: [{ ranks: { a: 1, b: 2, c: 3, d: 4 } }, { ranks: { a: 2, b: 1, c: 4, d: 3 } }] };
  assert.deepStrictEqual(finalPlacement(ev, P).map((u) => [u.key, u.place]), [['a', 1], ['b', 1], ['c', 3], ['d', 3]]);
});

test('MMR: Nullsumme bei gleichem K, Favorit gewinnt weniger', () => {
  const units = [{ key: 'a', total: 100, ids: ['a'] }, { key: 'b', total: 80, ids: ['b'] }, { key: 'c', total: 60, ids: ['c'] }, { key: 'd', total: 40, ids: ['d'] }];
  const pl = { a: { mmr: 1500, events: 10 }, b: { mmr: 1500, events: 10 }, c: { mmr: 1500, events: 10 }, d: { mmr: 1500, events: 10 } };
  const r = computeMmr(units, pl, {}, 96);
  const sum = Object.values(r).reduce((s, x) => s + x.delta, 0);
  assert.ok(Math.abs(sum) <= 2, 'Summe ' + sum);
  assert.ok(r.a.delta > r.b.delta && r.b.delta > 0 && r.c.delta < 0 && r.d.delta < r.c.delta);
  const fav = computeMmr(units, { ...pl, a: { mmr: 2000, events: 10 } }, {}, 96);
  assert.ok(fav.a.delta < r.a.delta, 'Favorit bekommt weniger');
  const newbie = computeMmr(units, { ...pl, a: { mmr: 1500, events: 0 } }, {}, 96);
  assert.ok(newbie.a.delta > r.a.delta, 'neue Spieler pendeln schneller ein');
});

test('MMR 2v2: Teammitglieder bekommen dieselbe Änderung', () => {
  const units = [{ key: 'A', total: 120, ids: ['a', 'd'] }, { key: 'B', total: 100, ids: ['b', 'c'] }];
  const pl = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, { mmr: 1500, events: 10 }]));
  const r = computeMmr(units, pl, {}, 192);
  assert.strictEqual(r.a.delta, r.d.delta);
  assert.strictEqual(r.b.delta, -r.a.delta);
});

const { makePlan, matchesPlan } = require('../src/tracks');
test('Streckenplan: Wiederholungen begrenzt, Kategorie ausgeglichen, Prüfung', () => {
  const pool = [{ track: 1, variant: 0, name: 'T1' }, { track: 9, variant: null, name: 'M' }, { track: 2, variant: null, name: 'S' }];
  for (let k = 0; k < 50; k++) {
    const p = makePlan(pool, 6, { maxRepeat: 2, glitchShare: 0.5 });
    const c = {}; p.forEach((e) => { c[e.track] = (c[e.track] || 0) + 1; });
    assert.ok(Object.values(c).every((n) => n <= 2));
    assert.strictEqual(p.filter((e) => e.glitch).length, 3);
  }
  assert.ok(matchesPlan({ track: 1, variant: 0 }, { track: 1, variant: 0 }));
  assert.ok(!matchesPlan({ track: 1, variant: 1 }, { track: 1, variant: 0 }));
  assert.ok(matchesPlan({ track: 9, variant: 0 }, { track: 9, variant: null }));
  assert.ok(!matchesPlan({ track: 2, variant: 0 }, { track: 9, variant: null }));
});

test('Punkte 15/11/7/2: im 2v2 ist Platz 1+4 einen Punkt schlechter als 2+3', () => {
  const p = require('../config.example.json').ranked.points;
  assert.strictEqual((p[0] + p[3]) - (p[1] + p[2]), -1);
  for (let i = 1; i < p.length; i++) assert.ok(p[i] < p[i - 1], 'streng fallend');
});

test('Streckenpakete ohne doppelte Varianten (solange der Pool reicht)', () => {
  const { makePlan } = require('../src/tracks');
  const pool = require('../config.example.json').ranked.trackPool;
  let seed = 1; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 200; k++) {
    const plan = makePlan(pool, 8, { maxRepeat: 1 }, rng);
    assert.strictEqual(new Set(plan.map((e) => `${e.track}:${e.variant}`)).size, 8);
    for (let i = 1; i < plan.length; i++) assert.notStrictEqual(plan[i].track, plan[i - 1].track);
  }
  assert.strictEqual(makePlan(pool, 30, { maxRepeat: 1 }, rng).length, 30);   // mehr Rennen als Varianten geht trotzdem
});

test('Strecken ohne Glitch werden nie als Glitch gelost (immer No-Glitch)', () => {
  const { makePlan, label } = require('../src/tracks');
  const pool = require('../config.example.json').ranked.trackPool;
  assert.deepStrictEqual(pool.filter((t) => t.noGlitch).map((t) => t.name).sort(),
    ['Mine Shaft', 'Radiator Springs 3', 'Radiator Springs Speedway', 'Tailfin Pass 2']);
  let seed = 7; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 300; k++) {
    const plan = makePlan(pool, 8, { maxRepeat: 1, glitchShare: 0.5 }, rng);
    for (const e of plan) if (e.noGlitch) { assert.strictEqual(e.glitch, false); assert.strictEqual(label(e), `${e.name} · 🚫 No-Glitch${e.tornado ? ' 🌪️' : ''}`); }
    assert.strictEqual(plan.filter((e) => e.glitch).length, 4);       // Anteil bleibt (genug Strecken mit Glitch)
  }
  const only = makePlan(pool.filter((t) => t.noGlitch), 4, { glitchShare: 0.5 }, rng);
  assert.ok(only.every((e) => !e.glitch));                            // nur glitchfreie -> kein Glitch-Rennen
});

test('/track: Bestzeiten je Variante, /rr: Ergebnis mit Zeiten', () => {
  const { Store } = require('../src/store');
  const s = new Store(':memory:');
  s.saveRace({ id: 'r1', track: 1, variant: 1, laps: 3, players: [{ mac: 'AA', name: 'A', place: 1, time_cs: 18000, best_cs: 5900 }] }, 1, { AA: 'a' });
  s.saveRace({ id: 'r2', track: 1, variant: 0, laps: 3, players: [{ mac: 'AA', name: 'A', place: 1, time_cs: 17000, best_cs: 5000 }] }, 1, { AA: 'a' });
  assert.strictEqual(s.trackRecords(1, 1).lap[0].cs, 5900);
  assert.strictEqual(s.trackRecords(1, 1).count, 1);
  assert.strictEqual(s.trackRecords(1, null).lap[0].cs, 5000);
  const R = require('../src/render');
  const cfg = require('../config.example.json');
  const ev = { lineup: [{ id: 'a', name: 'A' }], races: [{ raceId: 'r1', track: 1, variant: 1, laps: 3, ranks: { a: 1 } }], numRaces: 8 };
  const e = R.resultsEmbed(ev, cfg, 0, s.raceResults('r1'));
  assert.match(e.description, /3:00\.00/);
  assert.match(e.description, /\+15/);
});

test('noGlitchFFA: im FFA nie Glitch, im 2v2 weiterhin möglich', () => {
  const { makePlan } = require('../src/tracks');
  const pool = require('../config.example.json').ranked.trackPool;
  assert.deepStrictEqual(pool.filter((t) => t.noGlitchFFA).map((t) => t.name).sort(), ['Santa Carburera 3']);
  let seed = 11; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let g2v2 = 0, gOv1Ffa = 0;
  for (let k = 0; k < 400; k++) {
    for (const e of makePlan(pool, 8, { glitchShare: 0.5, format: 'FFA' }, rng)) {
      if (e.name === 'Santa Carburera 3') assert.strictEqual(e.glitch, false);
      if (e.name === 'Ornament Valley 1' && e.glitch) gOv1Ffa++;
    }
    for (const e of makePlan(pool, 8, { glitchShare: 0.5, format: '2v2' }, rng)) {
      if (e.name === 'Santa Carburera 3' && e.glitch) g2v2++;
    }
  }
  assert.ok(g2v2 > 0, 'im 2v2 kommt Santa Carburera 3 auch als Glitch vor');
  assert.ok(gOv1Ffa > 0, 'Ornament Valley 1 kommt im FFA wieder als Glitch vor');
});

test('tornado: No-Glitch-Kennzeichnung mit 🌪️, Glitch unverändert', () => {
  const { makePlan, category } = require('../src/tracks');
  const pool = require('../config.example.json').ranked.trackPool;
  assert.deepStrictEqual(pool.filter((t) => t.tornado).map((t) => t.name).sort(),
    ['Ornament Valley 3', 'Radiator Springs 3', 'Tailfin Pass 1', 'Tailfin Pass 3']);
  let seed = 5; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let sawNo = 0, sawGl = 0;
  for (let k = 0; k < 300; k++) {
    for (const e of makePlan(pool, 8, { glitchShare: 0.5, format: '2v2' }, rng)) {
      const c = category(e);
      if (e.tornado && !e.glitch) { assert.strictEqual(c, '🚫 No-Glitch 🌪️'); sawNo++; }
      else if (e.glitch) { assert.strictEqual(c, '⚡ Glitch'); if (e.tornado) sawGl++; }
      else assert.strictEqual(c, '🚫 No-Glitch');
    }
  }
  assert.ok(sawNo > 0 && sawGl > 0);
});
