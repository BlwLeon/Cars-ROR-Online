// MMR (Rating) nach einem Ranked-Event: paarweises Elo wie in der Mario-Kart-Lounge.
//
// Für jeden Spieler i und jeden Gegner j (FFA: alle anderen, 2v2: Team gegen Team):
//   Erwartung   E_ij = 1 / (1 + 10^((R_j - R_i) / scale))
//   Ergebnis    S_ij = 1 (mehr Punkte als j), 0.5 (gleich), 0 (weniger)
//   Abstand     M_ij = 1 + marginWeight * min(1, |P_i - P_j| / maxDiff)        (deutlicher Sieg zählt etwas mehr)
//   Änderung    ΔR_i = K_i / (N - 1) * Σ_j M_ij * (S_ij - E_ij)
// K_i = kNew für die ersten newEvents Events eines Spielers (schnelles Einpendeln), danach k.
// 2v2: Team-Rating = Mittel der beiden; jedes Mitglied bekommt die Teamänderung mit seinem eigenen K.
// Gegen stärkere Gegner gewinnt man also mehr und verliert weniger; Summe aller Änderungen ist bei gleichem K 0.

const DEFAULTS = { start: 1500, k: 32, kNew: 64, newEvents: 5, scale: 400, marginWeight: 0.5, floor: 0 };

const expected = (ri, rj, scale) => 1 / (1 + Math.pow(10, (rj - ri) / scale));

/**
 * units: [{ key, total, ids:[discordId…] }] (aus scoring.finalPlacement)
 * players: { id: { mmr, events } }   cfg: siehe DEFAULTS   maxDiff: größtmöglicher Punkteabstand im Event
 * -> { id: { before, after, delta } }
 */
function computeMmr(units, players, cfg = {}, maxDiff = 1) {
  const c = { ...DEFAULTS, ...cfg };
  const rating = (id) => players[id]?.mmr ?? c.start;
  const kOf = (id) => ((players[id]?.events ?? 0) < c.newEvents ? c.kNew : c.k);
  const uR = units.map((u) => u.ids.reduce((s, id) => s + rating(id), 0) / u.ids.length);
  const out = {};
  units.forEach((u, a) => {
    let sum = 0;
    units.forEach((v, b) => {
      if (a === b) return;
      const s = u.total > v.total ? 1 : u.total === v.total ? 0.5 : 0;
      const m = 1 + c.marginWeight * Math.min(1, Math.abs(u.total - v.total) / Math.max(1, maxDiff));
      sum += m * (s - expected(uR[a], uR[b], c.scale));
    });
    const share = sum / Math.max(1, units.length - 1);
    for (const id of u.ids) {
      const before = rating(id);
      const delta = Math.round(kOf(id) * share);
      out[id] = { before, after: Math.max(c.floor, before + delta), delta };
    }
  });
  return out;
}

/** Rang-Name für ein MMR (Liste in config.json -> ranks, aufsteigend nach min). */
function rankName(mmr, ranks) {
  let name = ranks?.[0]?.name ?? '';
  for (const r of ranks || []) if (mmr >= r.min) name = r.name;
  return name;
}

module.exports = { computeMmr, expected, rankName, DEFAULTS };
