// Nachrichten/Embeds als einfache Discord-API-Objekte (discord.js nimmt sie direkt an).
const { standings, pointsFor } = require('./scoring');
const { rankName } = require('./mmr');
const { label } = require('./tracks');

const COLOR = 0xe03a2f, GREEN = 0x2ecc71, GOLD = 0xf1c40f;
const TRACKS = { 0: 'Autovia', 1: 'Tailfin Pass', 2: 'Radiator Springs Speedway', 3: 'Motoropolis',
  4: 'Ornament Valley', 5: 'Santa Carburera', 6: 'Radiator Springs', 9: 'Mine Shaft' };
const NO_VARIANTS = new Set([2, 9]);
const medal = (p) => ({ 1: '🥇', 2: '🥈', 3: '🥉' }[p] || `**${p}.**`);
const mention = (id) => `<@${id}>`;
function trackName(r) {
  if (r.track == null) return 'Strecke ?';
  let n = TRACKS[r.track] ?? `Strecke ${r.track}`;
  if (r.variant != null && !NO_VARIANTS.has(r.track)) n += ` ${r.variant + 1}`;
  if (r.laps) n += ` · ${r.laps} Runde${r.laps === 1 ? '' : 'n'}`;
  return n;
}
function fmtCs(cs) {
  if (cs == null || cs >= 599999) return '–';
  return `${Math.floor(cs / 6000)}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

function queueEmbed(q, size) {
  return { color: q.length >= size ? GREEN : COLOR, title: `🏁 Ranked-Queue · ${q.length}/${size}`,
    description: q.length ? q.map((p, i) => `**${i + 1}.** ${p.name}${p.can_host ? ' 🏠' : ''}`).join('\n') : '*Niemand in der Queue.*',
    footer: { text: '/c beitreten · /ch beitreten + kann hosten · /d verlassen' } };
}

function voteMessage(ev, cfg) {
  const n = (f) => Object.values(ev.votes || {}).filter((v) => v === f).length;
  return {
    content: `${ev.lineup.map((p) => mention(p.id)).join(' ')}\n**Lobby ${ev.num}** ist gefunden! Stimmt ab, was gespielt wird ` +
      `(<t:${Math.floor(ev.voteDeadline / 1000)}:R> endet die Abstimmung, bei Gleichstand entscheidet der Zufall).`,
    embeds: [{ color: COLOR, title: '🗳️ Format', description: ev.lineup.map((p) =>
      `${p.name} (${p.mmr} MMR) — ${ev.votes?.[p.id] ? `✅ ${ev.votes[p.id]}` : '…'}`).join('\n'),
      footer: { text: `${ev.numRaces || cfg.ranked.races} Rennen · Punkte pro Platz ${cfg.ranked.points.join('/')}` } }],
    components: ev.status === 'voting' ? [{ type: 1, components: [
      { type: 2, style: 1, label: `FFA (${n('FFA')})`, custom_id: `vote:${ev.id}:FFA` },
      { type: 2, style: 1, label: `2v2 (${n('2v2')})`, custom_id: `vote:${ev.id}:2v2` }] }] : [],
    allowedMentions: { users: ev.lineup.map((p) => p.id) },
  };
}

function planText(plan) { return plan.map((e, i) => `\`${String(i + 1).padStart(2)}\` ${label(e)}`).join('\n'); }

function packageMessage(ev, cfg) {
  const n = (i) => Object.values(ev.pkgVotes || {}).filter((v) => v === i).length;
  const open = ev.status === 'trackvote';
  return {
    content: open ? `**Format: ${ev.format}**${ev.formatRandom ? ' (Gleichstand – Zufall 🎲)' : ''}\n🗺️ Welches Strecken-Paket wollt ihr fahren? ` +
      `Abstimmung endet <t:${Math.floor(ev.trackDeadline / 1000)}:R>, bei Gleichstand entscheidet der Zufall.`
      : `🗺️ **Gewählt: Paket ${ev.pkgChosen + 1}**${ev.pkgRandom ? ' (Gleichstand – Zufall 🎲)' : ''}`,
    embeds: ev.packages.map((p, i) => ({ color: !open && i === ev.pkgChosen ? GREEN : COLOR,
      title: `Paket ${i + 1}${open ? ` · ${n(i)} Stimme${n(i) === 1 ? '' : 'n'}` : (i === ev.pkgChosen ? ' ✅' : '')}`, description: planText(p) }))
      .filter((_, i) => open || i === ev.pkgChosen),
    components: open ? [{ type: 1, components: ev.packages.map((_, i) => ({ type: 2, style: 1, label: `Paket ${i + 1} (${n(i)})`, custom_id: `pkg:${ev.id}:${i}` })) }] : [],
  };
}

function setupMessage(ev, cfg, randomPick) {
  const teamTxt = ev.teams ? '\n\n**Teams** (nach MMR ausgeglichen)\n' + ['A', 'B'].map((t) =>
    `Team ${t}: ${ev.lineup.filter((p) => ev.teams[p.id] === t).map((p) => p.name).join(' & ')}`).join('\n') : '';
  const hostTxt = ev.host
    ? `🏠 **Host: ${mention(ev.host)}**\n1. Launcher → *Server* → *Selbst hosten*: **Auch online anbieten** anhaken, bei **Ranked-Code** \`${ev.rc}\` eintragen → **Server starten**.\n` +
      '2. Sobald der Server online ist, poste ich hier den Raumcode. Alle treten damit bei (*Server → Online-Räume*), dann *Spielen → Raum beitreten*.'
    : '🏠 **Noch kein Host.** Wer mit seinem Netzwerk hosten kann, schreibt hier `/ch`.';
  const planTxt = ev.plan?.length ? `\n\n**Streckenplan** (Host wählt genau diese Strecken; falsche Strecken werden nicht gewertet, ` +
    'Glitch/No-Glitch ist Spielregel)\n' + planText(ev.plan) : '';
  return { content: `**Format: ${ev.format}**${randomPick ? ' (Gleichstand – vom Zufall entschieden 🎲)' : ''}${teamTxt}\n\n${hostTxt}${planTxt}\n\n` +
      `Gefahren werden **${ev.numRaces || cfg.ranked.races} Rennen**. Nach jedem Rennen poste ich die Tabelle.`,
    allowedMentions: { users: ev.host ? [ev.host] : [] } };
}

function raceEmbed(ev, cfg, idx) {
  const r = ev.races[idx], pts = cfg.ranked.points;
  const order = ev.lineup.map((p) => ({ p, rank: r.ranks[p.id] ?? 0 }))
    .sort((a, b) => (a.rank || 99) - (b.rank || 99));
  const lines = order.map(({ p, rank }) => `${rank ? medal(rank) : '❌'} ${p.name} — **+${pointsFor(rank, pts)}**${r.dnf?.includes(p.id) ? ' *(ausgezählt)*' : ''}${ev.teams ? ` · Team ${ev.teams[p.id]}` : ''}`);
  const notes = [];
  if (r.missing?.length) notes.push(`Nicht im Rennen (0 Punkte): ${r.missing.map((id) => ev.lineup.find((p) => p.id === id)?.name).join(', ')}`);
  if (r.unknown?.length) notes.push(`Nicht verknüpft/nicht im Lineup (ignoriert): ${r.unknown.join(', ')}`);
  if (r.edited) notes.push('✏️ manuell korrigiert');
  const cat = ev.plan?.[idx] ? ` · ${ev.plan[idx].glitch ? '⚡ Glitch' : '🚫 No-Glitch'}` : '';
  return { color: COLOR, title: `🏁 Rennen ${idx + 1}/${ev.numRaces || cfg.ranked.races} · ${trackName(r)}${cat}`, description: lines.join('\n') +
    (notes.length ? `\n\n*${notes.join('\n')}*` : '') };
}

function tableEmbed(ev, cfg) {
  const { rows, teams } = standings(ev, cfg.ranked.points);
  const pl = (r) => r.pts.length ? r.pts.join(' · ') : '–';
  const desc = teams
    ? teams.map((t, i) => `${medal(i + 1)} **Team ${t.team}** — **${t.total}**\n` + t.members.map((m) => ` ${m.name}: ${m.total}  (${pl(m)})`).join('\n')).join('\n\n')
    : rows.map((r, i) => `${medal(i + 1)} **${r.name}** — **${r.total}**  (${pl(r)})`).join('\n');
  return { color: GOLD, title: `📊 Tabelle Lobby ${ev.num} · ${ev.format}`, description: desc,
    footer: { text: `Rennen ${ev.races.length}/${ev.numRaces || cfg.ranked.races} · Fehler? /edittable rennen spieler platz` } };
}

function finalEmbed(ev, cfg) {
  const ranks = cfg.ranks || [];
  const lines = ev.result.map((x) => `${medal(x.place)} **${x.name}** — ${x.total} Punkte · ${x.before} → **${x.after}** ` +
    `(${x.delta >= 0 ? '+' : ''}${x.delta})${rankName(x.after, ranks) ? ` · ${rankName(x.after, ranks)}` : ''}`);
  return { color: GREEN, title: `🏆 Ergebnis Lobby ${ev.num} · ${ev.format}`, description: lines.join('\n'),
    footer: { text: `${ev.races.length} Rennen · MMR aktualisiert` }, timestamp: new Date(ev.finishedAt || Date.now()).toISOString() };
}

function leaderboardEmbed(rows, cfg, title = '🏆 Ranked-Rangliste') {
  const ranks = cfg.ranks || [];
  return { color: GOLD, title, description: rows.length ? rows.map((p, i) => `${medal(i + 1)} **${p.name}** — ${p.mmr} MMR` +
    `${rankName(p.mmr, ranks) ? ` · ${rankName(p.mmr, ranks)}` : ''} · ${p.events} Events, ${p.wins} Siege`).join('\n') : '*Noch keine gewerteten Events.*',
    timestamp: new Date().toISOString() };
}

module.exports = { COLOR, TRACKS, trackName, fmtCs, medal, mention, queueEmbed, voteMessage, packageMessage, setupMessage, raceEmbed, tableEmbed, finalEmbed, leaderboardEmbed };
