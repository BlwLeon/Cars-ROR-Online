// Messages/embeds as plain Discord API objects (discord.js accepts them directly).
const { standings, racePoints } = require('./scoring');
const { rankName } = require('./mmr');
const { label, category } = require('./tracks');

const COLOR = 0xe03a2f, GREEN = 0x2ecc71, GOLD = 0xf1c40f;
const TRACKS = { 0: 'Autovia', 1: 'Tailfin Pass', 2: 'Radiator Springs Speedway', 3: 'Motoropolis',
  4: 'Ornament Valley', 5: 'Santa Carburera', 6: 'Radiator Springs', 9: 'Mine Shaft' };
const NO_VARIANTS = new Set([2, 9]);
const medal = (p) => ({ 1: '🥇', 2: '🥈', 3: '🥉' }[p] || `**${p}.**`);
const mention = (id) => `<@${id}>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function trackName(r) {
  if (r.track == null) return 'Track ?';
  let n = TRACKS[r.track] ?? `Track ${r.track}`;
  if (r.variant != null && !NO_VARIANTS.has(r.track)) n += ` ${r.variant + 1}`;
  if (r.laps) n += ` · ${plural(r.laps, 'lap')}`;
  return n;
}
function fmtCs(cs) {
  if (cs == null || cs >= 599999) return '–';
  return `${Math.floor(cs / 6000)}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

function queueEmbed(q, size) {
  return { color: q.length >= size ? GREEN : COLOR, title: `🏁 Ranked Queue · ${q.length}/${size}`,
    description: q.length ? q.map((p, i) => `**${i + 1}.** ${p.name}${p.can_host ? ' 🏠' : ''}`).join('\n') : '*Nobody in the queue.*',
    footer: { text: '/c join · /ch join + can host · /d leave' } };
}

function voteMessage(ev, cfg) {
  const n = (f) => Object.values(ev.votes || {}).filter((v) => v === f).length;
  return {
    content: `${ev.lineup.map((p) => mention(p.id)).join(' ')}\n**Lobby ${ev.num}** is ready! Vote for the format ` +
      `(voting ends <t:${Math.floor(ev.voteDeadline / 1000)}:R>, a tie is decided at random).`,
    embeds: [{ color: COLOR, title: '🗳️ Format', description: ev.lineup.map((p) =>
      `${p.name} (${p.mmr} MMR) — ${ev.votes?.[p.id] ? `✅ ${ev.votes[p.id]}` : '…'}`).join('\n'),
      footer: { text: `${ev.numRaces || cfg.ranked.races} races · points per place ${cfg.ranked.points.join('/')}` } }],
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
    content: open ? `**Format: ${ev.format}**${ev.formatRandom ? ' (tie – random 🎲)' : ''}\n🗺️ Which track package do you want to race? ` +
      `Voting ends <t:${Math.floor(ev.trackDeadline / 1000)}:R>, a tie is decided at random.`
      : `🗺️ **Chosen: Package ${ev.pkgChosen + 1}**${ev.pkgRandom ? ' (tie – random 🎲)' : ''}`,
    embeds: ev.packages.map((p, i) => ({ color: !open && i === ev.pkgChosen ? GREEN : COLOR,
      title: `Package ${i + 1}${open ? ` · ${plural(n(i), 'vote')}` : (i === ev.pkgChosen ? ' ✅' : '')}`, description: planText(p) }))
      .filter((_, i) => open || i === ev.pkgChosen),
    components: open ? [{ type: 1, components: ev.packages.map((_, i) => ({ type: 2, style: 1, label: `Package ${i + 1} (${n(i)})`, custom_id: `pkg:${ev.id}:${i}` })) }] : [],
  };
}

function setupMessage(ev, cfg, randomPick) {
  const teamTxt = ev.teams ? '\n\n**Teams** (balanced by MMR)\n' + ['A', 'B'].map((t) =>
    `Team ${t}: ${ev.lineup.filter((p) => ev.teams[p.id] === t).map((p) => p.name).join(' & ')}`).join('\n') : '';
  const hostTxt = ev.host
    ? `🏠 **Host: ${mention(ev.host)}**\n1. Launcher → *Server* → *Host yourself*: tick **Also offer online**, enter \`${ev.rc}\` as **Ranked code** → **Start server**.\n` +
      '2. As soon as the server is online, I will post the room code here. Everyone joins with it (*Server → Online rooms*), then *Play → Join a room*.'
    : '🏠 **No host yet.** Whoever can host on their network, type `/ch` here.';
  const planTxt = ev.plan?.length ? '\n\n**Track plan** (the host picks exactly these tracks; wrong tracks are not rated, ' +
    'Glitch/No-Glitch is a race rule)\n' + planText(ev.plan) : '';
  return { content: `**Format: ${ev.format}**${randomPick ? ' (tie – decided at random 🎲)' : ''}${teamTxt}\n\n${hostTxt}${planTxt}\n\n` +
      `We race **${ev.numRaces || cfg.ranked.races} races**. After every race I post the table.`,
    allowedMentions: { users: ev.host ? [ev.host] : [] } };
}

function raceEmbed(ev, cfg, idx) {
  const r = ev.races[idx], pts = cfg.ranked.points;
  const order = ev.lineup.map((p) => ({ p, rank: r.ranks[p.id] ?? 0 }))
    .sort((a, b) => (a.rank || 99) - (b.rank || 99));
  const lines = order.map(({ p, rank }) => `${rank ? medal(rank) : '❌'} ${p.name} — **+${racePoints(r, p.id, pts)}**` +
    `${r.dnf?.includes(p.id) ? ' *(DNF)*' : ''}${r.bonus?.[p.id] ? ' *(disconnect)*' : ''}${ev.teams ? ` · Team ${ev.teams[p.id]}` : ''}`);
  const notes = [];
  if (r.missing?.length) notes.push(`Not in the race (0 points): ${r.missing.map((id) => ev.lineup.find((p) => p.id === id)?.name).join(', ')}`);
  if (r.unknown?.length) notes.push(`Not linked / not in the lineup (ignored): ${r.unknown.join(', ')}`);
  if (r.edited) notes.push('✏️ manually corrected');
  const cat = ev.plan?.[idx] && category(ev.plan[idx]) ? ` · ${category(ev.plan[idx])}` : '';
  return { color: COLOR, title: `🏁 Race ${idx + 1}/${ev.numRaces || cfg.ranked.races} · ${trackName(r)}${cat}`, description: lines.join('\n') +
    (notes.length ? `\n\n*${notes.join('\n')}*` : '') };
}

/** /rr: Ergebnis eines Rennens mit Zeiten (rows aus store.raceResults) */
function resultsEmbed(ev, cfg, idx, rows) {
  const r = ev.races[idx], pts = cfg.ranked.points;
  const name = (x) => ev.lineup.find((p) => p.id === x.discord_id)?.name ?? x.name ?? '?';
  const lines = rows.map((x) => {
    const rank = x.discord_id ? r.ranks[x.discord_id] ?? 0 : 0;
    const p = x.discord_id && ev.lineup.some((l) => l.id === x.discord_id) ? ` — **+${racePoints(r, x.discord_id, pts)}**` : ' *(not in lobby)*';
    return `${rank ? medal(rank) : '▫️'} ${name(x)} · ${x.dnf ? 'DNF' : fmtCs(x.time_cs)} · best lap ${fmtCs(x.best_cs)}${p}`;
  });
  return { color: COLOR, title: `⏱️ Race ${idx + 1}/${ev.numRaces || cfg.ranked.races} · ${trackName(r)}`,
    description: lines.length ? lines.join('\n') : '*No times for this race (entered by hand with /edittable).*',
    footer: { text: 'Points after corrections · /table for the standings' } };
}

function tableEmbed(ev, cfg) {
  const { rows, teams } = standings(ev, cfg.ranked.points);
  const pl = (r) => r.pts.length ? r.pts.join(' · ') : '–';
  const desc = teams
    ? teams.map((t, i) => `${medal(i + 1)} **Team ${t.team}** — **${t.total}**\n` + t.members.map((m) => ` ${m.name}: ${m.total}  (${pl(m)})`).join('\n')).join('\n\n')
    : rows.map((r, i) => `${medal(i + 1)} **${r.name}** — **${r.total}**  (${pl(r)})`).join('\n');
  return { color: GOLD, title: `📊 Table Lobby ${ev.num} · ${ev.format}`, description: desc,
    footer: { text: `Race ${ev.races.length}/${ev.numRaces || cfg.ranked.races} · Mistake? /edittable race player place` } };
}

function finalEmbed(ev, cfg) {
  const ranks = cfg.ranks || [];
  const lines = ev.result.map((x) => `${medal(x.place)} **${x.name}** — ${x.total} points · ${x.before} → **${x.after}** ` +
    `(${x.delta >= 0 ? '+' : ''}${x.delta})${rankName(x.after, ranks) ? ` · ${rankName(x.after, ranks)}` : ''}`);
  return { color: GREEN, title: `🏆 Result Lobby ${ev.num} · ${ev.format}`, description: lines.join('\n'),
    footer: { text: `${plural(ev.races.length, 'race')} · MMR updated` }, timestamp: new Date(ev.finishedAt || Date.now()).toISOString() };
}

function leaderboardEmbed(rows, cfg, title = '🏆 Ranked Leaderboard') {
  const ranks = cfg.ranks || [];
  return { color: GOLD, title, description: rows.length ? rows.map((p, i) => `${medal(i + 1)} **${p.name}** — ${p.mmr} MMR` +
    `${rankName(p.mmr, ranks) ? ` · ${rankName(p.mmr, ranks)}` : ''} · ${plural(p.events, 'event')}, ${plural(p.wins, 'win')}`).join('\n') : '*No rated events yet.*',
    timestamp: new Date().toISOString() };
}

module.exports = { COLOR, TRACKS, trackName, fmtCs, medal, mention, queueEmbed, voteMessage, packageMessage, setupMessage, raceEmbed, resultsEmbed, tableEmbed, finalEmbed, leaderboardEmbed };
