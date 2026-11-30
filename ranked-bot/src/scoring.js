// Punkte und Tabellen eines Ranked-Events – reine Logik ohne Discord.
//
// Ein Rennen wird als Rangfolge der Lineup-Spieler gespeichert: race.ranks = { <discordId>: 1..4 | 0 }.
// Ausgezählte (DNF) bekommen den Platz, auf dem der Server sie gewertet hat (hinter allen im Ziel) und dessen
// Punkte – wie im Spiel. 0 = gar nicht im Rennen (Verbindung verloren, nicht beigetreten) -> 0 Punkte.

/** Rangfolge der Lineup-Spieler aus einem Server-Rennen. byMac: MAC -> discordId (nur Lineup-Spieler). */
function ranksFromRace(race, byMac, lineupIds) {
  const rows = [];
  const unknown = [];
  for (const p of race.players || []) {
    const id = byMac[String(p.mac || '').toUpperCase()];
    if (!id) { unknown.push(p.name || p.mac); continue; }
    if (rows.some((r) => r.id === id)) continue;            // zwei PCs desselben Spielers: erster zählt
    rows.push({ id, place: Number(p.place) || 99, dnf: !!p.dnf });
  }
  rows.sort((a, b) => (a.dnf - b.dnf) || (a.place - b.place));
  const ranks = Object.fromEntries(lineupIds.map((id) => [id, 0]));
  let n = 0;
  for (const r of rows) ranks[r.id] = ++n;            // Server-Reihenfolge, Ausgezählte schon hinten
  const missing = lineupIds.filter((id) => !rows.some((r) => r.id === id));
  return { ranks, unknown, missing, dnf: rows.filter((r) => r.dnf).map((r) => r.id), counted: rows.length };
}

const pointsFor = (rank, points) => (rank > 0 ? points[rank - 1] ?? 0 : 0);
/** Punkte eines Spielers in einem Rennen inkl. Ausgleich (/dcpoints: race.bonus[id]) */
const racePoints = (race, id, points) => pointsFor(race.ranks[id] ?? 0, points) + (race.bonus?.[id] || 0);

/** Tabelle: Summen je Spieler (und je Team bei 2v2), sortiert. */
function standings(ev, points) {
  const rows = ev.lineup.map((p) => {
    const pts = ev.races.map((r) => racePoints(r, p.id, points));
    return { id: p.id, name: p.name, team: ev.teams ? ev.teams[p.id] : null, pts, total: pts.reduce((a, b) => a + b, 0) };
  });
  rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  let teams = null;
  if (ev.format === '2v2' && ev.teams) {
    const m = new Map();
    for (const r of rows) {
      const t = m.get(r.team) || { team: r.team, total: 0, members: [] };
      t.total += r.total; t.members.push(r); m.set(r.team, t);
    }
    teams = [...m.values()].sort((a, b) => b.total - a.total);
  }
  return { rows, teams };
}

/**
 * /edittable: Platz eines Spielers in einem Rennen setzen. place 0 = DNF/nicht dabei. Gibt den vorherigen Platz zurück.
 * War der Spieler im Ziel, tauscht er mit dem, der den Platz hatte. War er DNF/fehlte (z. B. Verbindung weg),
 * wird er eingereiht und die Fahrer ab diesem Platz rutschen eins nach hinten.
 */
function setRank(race, id, place) {
  const old = race.ranks[id] ?? 0;
  if (place > 0) {
    if (old > 0) {
      const other = Object.keys(race.ranks).find((k) => k !== id && race.ranks[k] === place);
      if (other) race.ranks[other] = old;
    } else {
      for (const k of Object.keys(race.ranks)) if (k !== id && race.ranks[k] >= place) race.ranks[k] += 1;
    }
  }
  race.ranks[id] = place;
  if (race.bonus) delete race.bonus[id];       // Platz von Hand korrigiert -> DC-Ausgleich gilt nicht mehr
  // Lücken schließen (z. B. nach DNF-Setzen): Plätze der Angekommenen wieder 1..n
  const fin = Object.entries(race.ranks).filter(([, r]) => r > 0).sort((a, b) => a[1] - b[1]);
  fin.forEach(([k], i) => { race.ranks[k] = i + 1; });
  race.edited = true;
  return old;
}

/** Endplatzierung des Events: Spieler (FFA) bzw. Teams (2v2) nach Punkten, gleiche Punkte = gleicher Platz. */
function finalPlacement(ev, points) {
  const { rows, teams } = standings(ev, points);
  const units = teams ? teams.map((t) => ({ key: t.team, total: t.total, ids: t.members.map((m) => m.id) }))
    : rows.map((r) => ({ key: r.id, total: r.total, ids: [r.id] }));
  let place = 0, prev = null;
  units.forEach((u, i) => { if (u.total !== prev) { place = i + 1; prev = u.total; } u.place = place; });
  return units;
}

module.exports = { ranksFromRace, pointsFor, racePoints, standings, setRank, finalPlacement };
