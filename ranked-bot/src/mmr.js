// MMR (rating) after a ranked event: pairwise Elo like in the Mario Kart Lounge.
//
// For every player i and every opponent j (FFA: everyone else, 2v2: team vs. team):
//   expected    E_ij = 1 / (1 + 10^((R_j - R_i) / scale))
//   result      S_ij = 1 (more points than j), 0.5 (equal), 0 (fewer)
//   margin      M_ij = 1 + marginWeight * min(1, |P_i - P_j| / maxDiff)        (a clear win counts a bit more)
//   change      dR_i = K_i / (N - 1) * sum_j M_ij * (S_ij - E_ij)
// K_i = kNew for a player's first newEvents events (fast placement), k afterwards.
// 2v2: team rating = average of both; each member gets the team change with their own K.
// Beating stronger opponents gains more and losing to them costs less; with equal K all changes sum to 0.

const DEFAULTS = { start: 1000, k: 32, kNew: 64, newEvents: 5, scale: 400, marginWeight: 0.5, floor: 0 };

const expected = (ri, rj, scale) => 1 / (1 + Math.pow(10, (rj - ri) / scale));

/**
 * units: [{ key, total, ids:[discordId…] }] (from scoring.finalPlacement)
 * players: { id: { mmr, events } }   cfg: see DEFAULTS   maxDiff: largest possible point gap in the event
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

/** Rank name for an MMR (list in config.json -> ranks, ascending by min). */
function rankName(mmr, ranks) {
  let name = ranks?.[0]?.name ?? '';
  for (const r of ranks || []) if (mmr >= r.min) name = r.name;
  return name;
}

module.exports = { computeMmr, expected, rankName, DEFAULTS };
