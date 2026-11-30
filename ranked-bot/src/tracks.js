// Streckenpakete: Nach der Format-Abstimmung erzeugt der Bot mehrere zufällige Pakete (je ein kompletter
// Streckenplan für das Event), die Spieler stimmen ab, der Host fährt den Plan ab.
// Regeln für ausgewogene Pakete: jede Strecke höchstens `maxRepeat` mal, nie zweimal direkt hintereinander,
// Glitch/No-Glitch möglichst im Verhältnis `glitchShare`.

/** pool: [{ track, variant, name }]  -> [{ track, variant, name, glitch }] mit n Rennen */
function makePlan(pool, n, opts = {}, rng = Math.random) {
  // zufälliger Aufbau kann sich festfahren (nur noch erlaubte Strecke = die letzte) -> mehrmals versuchen
  let best = null;
  for (let t = 0; t < 60; t++) {
    const p = drawPlan(pool, n, opts, rng);
    if (p.ok) return p.plan;
    if (!best || p.bad < best.bad) best = p;
  }
  return best ? best.plan : [];
}

function drawPlan(pool, n, { maxRepeat = 2, glitchShare = 0.5 } = {}, rng = Math.random) {
  if (!pool.length) return { ok: true, plan: [], bad: 0 };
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
    plan.push({ track: p.track, variant: p.variant ?? null, name: p.name });
  }
  // Kategorie: genau round(n * glitchShare) Glitch-Rennen, zufällig verteilt
  const g = Math.round(n * glitchShare);
  const idx = plan.map((_, i) => i);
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

const label = (e) => `${e.name} · ${e.glitch ? '⚡ Glitch' : '🚫 No-Glitch'}`;

module.exports = { makePlan, makePackages, matchesPlan, label };
