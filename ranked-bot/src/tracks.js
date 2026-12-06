// Track packages: after the format vote the bot rolls several random packages (each a complete track plan
// for the event), the players vote, the host drives the plan.
// Rules: each track variant at most `maxRepeat` times (default 1 = no duplicates; raised automatically only if the
// event has more races than the pool has variants), never the same track twice in a row, Glitch/No-Glitch in the ratio `glitchShare`.
// Varianten ohne Glitch-Abkürzung (`noGlitch: true` im Pool) werden nie als Glitch gelost (immer No-Glitch);
// `noGlitchFFA: true` = Glitch nur im 2v2 möglich, im FFA immer No-Glitch.
// `tornado: true` = Tornado-Glitch im No-Glitch erlaubt (Anzeige '🚫 No-Glitch 🌪️').

/** pool: [{ track, variant, name, noGlitch? }]  -> [{ track, variant, name, glitch, noGlitch? }] mit n Rennen */
function makePlan(pool, n, opts = {}, rng = Math.random) {
  // a random build can get stuck (only allowed track = the previous one) -> retry
  let best = null;
  for (let t = 0; t < 60; t++) {
    const p = drawPlan(pool, n, opts, rng);
    if (p.ok) return p.plan;
    if (!best || p.bad < best.bad) best = p;
  }
  return best ? best.plan : [];
}

function drawPlan(pool, n, { maxRepeat = 1, glitchShare = 0.5, format = null } = {}, rng = Math.random) {
  if (!pool.length) return { ok: true, plan: [], bad: 0 };
  maxRepeat = Math.max(maxRepeat, Math.ceil(n / pool.length));      // mehr Rennen als Varianten: Wiederholung nötig
  let bad = 0;
  const plan = [];
  const count = new Map();
  for (let i = 0; i < n; i++) {
    const key = (p) => `${p.track}:${p.variant ?? ''}`;
    let cands = pool.filter((p) => (count.get(key(p)) || 0) < maxRepeat && (!plan.length || plan[plan.length - 1].track !== p.track));
    if (!cands.length) { bad++; cands = pool.filter((p) => !plan.length || key(plan[plan.length - 1]) !== key(p)); }
    if (!cands.length) cands = pool;
    const p = cands[Math.floor(rng() * cands.length)];
    count.set(key(p), (count.get(key(p)) || 0) + 1);
    const noGlitch = p.noGlitch || (format === 'FFA' && p.noGlitchFFA);   // manche Glitches gehen nur im 2v2
    plan.push({ track: p.track, variant: p.variant ?? null, name: p.name, ...(noGlitch ? { noGlitch: true } : {}), ...(p.tornado ? { tornado: true } : {}) });
  }
  // category: round(n * glitchShare) glitch races, randomly placed – only on variants that have a glitch
  const idx = plan.map((_, i) => i).filter((i) => !plan[i].noGlitch);
  const g = Math.min(Math.round(n * glitchShare), idx.length);
  plan.forEach((e) => { e.glitch = false; });
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  idx.forEach((k, i) => { plan[k].glitch = i < g; });
  return { ok: bad === 0, plan, bad };
}

function makePackages(pool, n, count, opts, rng = Math.random) {
  return Array.from({ length: count }, () => makePlan(pool, n, opts, rng));
}

/** Passt ein gefahrenes Rennen zum Plan? (Variante nur, wenn im Plan festgelegt) */
function matchesPlan(race, entry) {
  if (!entry) return true;
  if (race.track == null || Number(race.track) !== Number(entry.track)) return false;
  return entry.variant == null || race.variant == null || Number(race.variant) === Number(entry.variant);
}

// 🌪️ = Tornado-Speed-Glitch ist auf dieser Strecke auch im No-Glitch erlaubt (zufällige Tornado-Interaktionen nicht bestrafen)
const category = (e) => (e.glitch && !e.noGlitch ? '⚡ Glitch' : `🚫 No-Glitch${e.tornado ? ' 🌪️' : ''}`);
const label = (e) => `${e.name} · ${category(e)}`;

module.exports = { makePlan, makePackages, matchesPlan, label, category };
