// Slash commands and their handlers.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const R = require('./render');
const { rankName } = require('./mmr');

// alle Strecken-Varianten des Spiels einzeln wählbar (Wert "Strecke:Variante", Variante leer = Strecke ohne Varianten)
const VARIANTS = [[0, 2], [1, 3], [2, 0], [3, 2], [4, 3], [5, 3], [6, 3], [9, 0]];
const TRACK_CHOICES = VARIANTS.flatMap(([t, n]) => (n ? Array.from({ length: n }, (_, v) => ({ name: `${R.TRACKS[t]} ${v + 1}`, value: `${t}:${v}` }))
  : [{ name: R.TRACKS[t], value: `${t}:` }]));
const ADMIN = PermissionFlagsBits.ManageMessages;

function definitions(cfg) {
  return [
    new SlashCommandBuilder().setName('link').setDescription('Link the launcher to your Discord account (get a code for the launcher)'),
    new SlashCommandBuilder().setName('unlink').setDescription('Remove all launchers linked to your account (admins: of another player)')
      .addUserOption((o) => o.setName('player').setDescription('Admin only: player to unlink (empty = you)')),
    new SlashCommandBuilder().setName('c').setDescription('Join the ranked queue'),
    new SlashCommandBuilder().setName('ch').setDescription('Join the queue and offer to host (inside a lobby: volunteer as host)'),
    new SlashCommandBuilder().setName('d').setDescription('Leave the ranked queue'),
    new SlashCommandBuilder().setName('queue').setDescription('Show who is in the ranked queue'),
    new SlashCommandBuilder().setName('noshow').setDescription(`Report a player who did not show up (removed, −${cfg.ranked.noShowPenalty ?? 50} MMR, lobby continues)`)
      .addUserOption((o) => o.setName('player').setDescription('Player who did not show up').setRequired(true)),
    new SlashCommandBuilder().setName('table').setDescription('Show the current table of this lobby'),
    new SlashCommandBuilder().setName('edittable').setDescription('Fix the table (wrong place, disconnect, missing race)')
      .addIntegerOption((o) => o.setName('race').setDescription('Race number (race that was not recorded: next number)').setRequired(true).setMinValue(1).setMaxValue(30))
      .addUserOption((o) => o.setName('player').setDescription('Which driver').setRequired(true))
      .addIntegerOption((o) => o.setName('place').setDescription('Correct place (0 = not in the race at all, e.g. lost connection)').setRequired(true).setMinValue(0).setMaxValue(cfg.ranked.roomSize)),
    new SlashCommandBuilder().setName('dcpoints').setDescription(`Disconnect: give a player last-place points +${cfg.ranked.dcBonus ?? 2} for a race`)
      .addUserOption((o) => o.setName('player').setDescription('Driver who disconnected').setRequired(true))
      .addIntegerOption((o) => o.setName('race').setDescription('Race number').setRequired(true).setMinValue(1).setMaxValue(30)),
    new SlashCommandBuilder().setName('mmr').setDescription('MMR and stats of a player')
      .addUserOption((o) => o.setName('player').setDescription('Player (empty = you)')),
    new SlashCommandBuilder().setName('leaderboard').setDescription('Ranked leaderboard'),
    new SlashCommandBuilder().setName('h2h').setDescription('Head-to-head of two drivers (races)')
      .addUserOption((o) => o.setName('a').setDescription('Driver A').setRequired(true))
      .addUserOption((o) => o.setName('b').setDescription('Driver B').setRequired(true)),
    new SlashCommandBuilder().setName('track').setDescription('Fastest laps on a track')
      .addStringOption((o) => o.setName('track').setDescription('Track and variant').setRequired(true).addChoices(...TRACK_CHOICES)),
    new SlashCommandBuilder().setName('rr').setDescription('Race results with times (in a lobby: last race)')
      .addIntegerOption((o) => o.setName('race').setDescription('Race number (empty = last race)').setMinValue(1).setMaxValue(30)),
    new SlashCommandBuilder().setName('stop').setDescription('Admin: clear the queue or cancel this lobby\'s event (no rating)')
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('forcestart').setDescription('Admin: start a lobby right now with the players in the queue (min. 2)')
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('forceclose').setDescription('Admin: end a ranked lobby immediately without MMR (channel gets deleted)')
      .addIntegerOption((o) => o.setName('lobby').setDescription('Lobby number (empty = this channel)').setMinValue(1))
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('editraceamount').setDescription('Admin: change the number of races (in a lobby: only that one, otherwise for new lobbies)')
      .addIntegerOption((o) => o.setName('amount').setDescription('Races per event').setRequired(true).setMinValue(1).setMaxValue(30))
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('submit').setDescription('Admin: rate the table now (no correction window, with the races so far)')
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('penalty').setDescription('Admin: MMR penalty for a player (no-show, leaving, unsportsmanlike)')
      .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('MMR to subtract').setRequired(true).setMinValue(1).setMaxValue(500))
      .addStringOption((o) => o.setName('reason').setDescription('Reason (shown publicly)').setMaxLength(200))
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('reseteverything').setDescription('Admin: delete ALL ranked data (MMR, stats, events) – asks for confirmation')
      .addBooleanOption((o) => o.setName('links').setDescription('Also remove all launcher links (everyone has to /link again)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('togglemessageclear').setDescription('Admin: in THIS channel delete normal messages (commands only) – on/off')
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('syncroles').setDescription('Admin: give every ranked player the role of their current rank')
      .setDefaultMemberPermissions(ADMIN),
    new SlashCommandBuilder().setName('closechannel').setDescription('Admin: delete the channel of a finished lobby right away')
      .setDefaultMemberPermissions(ADMIN),
  ].map((c) => c.setDMPermission(false).toJSON());
}

function makeHandlers({ store, events, cfg, isAdmin, isQueueChannel, queueChanged, startLobby, roles, resetEverything, announce, toggleClear }) {
  const name = (i) => i.member?.displayName ?? i.user.globalName ?? i.user.username;
  const eph = (i, content) => i.reply({ content, ephemeral: true });
  const lobbyEvent = (i) => {
    const ev = store.eventByChannel(i.channelId);
    return ev && !['done', 'cancelled'].includes(ev.status) ? ev : null;
  };
  const ADMINS_ONLY = 'Admins only.';

  async function join(i, canHost) {
    if (!isQueueChannel(i.channel)) {
      const ev = lobbyEvent(i);
      if (canHost && ev) {                                   // /ch inside a lobby: volunteer as host
        const r = await events.serial(() => events.volunteerHost(store.eventByChannel(i.channelId), i.user.id));
        return r.ok ? i.reply({ content: `🏠 ${name(i)} is hosting.` }) : eph(i, r.msg);
      }
      return eph(i, `The queue is in #${cfg.channels.queue}.`);
    }
    if (!store.macsOf(i.user.id).length) {
      return eph(i, 'You are not linked yet: type `/link` and enter the code in the launcher under *Profile → Discord (ranked)*.');
    }
    const active = events.activeFor(i.user.id);
    if (active) return eph(i, `You are currently playing in Lobby ${active.num} (<#${active.channelId}>).`);
    const isNew = store.queueAdd(i.user.id, name(i), canHost);
    const q = store.queue();
    await i.reply({ content: `${name(i)}: ${isNew ? '✅ joined the queue' : canHost ? '🏠 can host now' : 'you are already in the queue'}`,
      embeds: [R.queueEmbed(q, cfg.ranked.roomSize)] });
    await queueChanged();
  }

  return {
    async link(i) {
      const code = store.newLinkCode(i.user.id, cfg.ranked.linkCodeMinutes);
      const n = store.macsOf(i.user.id).length;
      return eph(i, `🔗 Your code: **\`${code}\`** (valid for ${cfg.ranked.linkCodeMinutes} minutes)\n` +
        'Launcher → *Profile* → *Discord (ranked)*: enter the code → **Link**.' +
        (n ? `\n*PCs already linked: ${n}. Another PC will be added.*` : ''));
    },
    async unlink(i) {
      const u = i.options.getUser('player') ?? i.user;
      if (u.id !== i.user.id && !isAdmin(i.member)) return eph(i, 'Only admins can unlink other players.');
      const active = events.activeFor(u.id);
      if (active) return eph(i, `Not possible during a running lobby (Lobby ${active.num}).`);
      store.queueRemove(u.id);
      const n = store.unlink(u.id);
      const who = u.id === i.user.id ? 'Your account' : `**${u.username}**`;
      return eph(i, n ? `🔓 ${who}: ${n} launcher${n === 1 ? '' : 's'} unlinked. MMR and stats are kept. Use \`/link\` to link again.`
        : `${who} had no linked launcher.`);
    },
    c: (i) => join(i, false),
    ch: (i) => join(i, true),
    async d(i) {
      if (!isQueueChannel(i.channel)) return eph(i, `The queue is in #${cfg.channels.queue}.`);
      if (!store.queueRemove(i.user.id)) return eph(i, 'You are not in the queue.');
      return i.reply({ content: `${name(i)}: left the queue.`, embeds: [R.queueEmbed(store.queue(), cfg.ranked.roomSize)] });
    },
    async table(i) {
      const ev = store.eventByChannel(i.channelId);
      if (!ev || !ev.format) return eph(i, 'No ranked lobby here (or the format has not been decided yet).');
      return i.reply({ embeds: [R.tableEmbed(ev, cfg)] });
    },
    async edittable(i) {
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Only inside a running ranked lobby.');
      const r = await events.serial(() => events.editTable(store.eventByChannel(i.channelId), {
        by: i.user.id, isAdmin: isAdmin(i.member), raceNo: i.options.getInteger('race'),
        target: i.options.getUser('player').id, place: i.options.getInteger('place') }));
      return r.ok ? eph(i, '✏️ Changed – the new table is in the channel.') : eph(i, r.msg);
    },
    async queue(i) {
      const q = store.queue();
      const mins = (r) => Math.floor((Date.now() - r.joined_at) / 60000);
      const e = R.queueEmbed(q, cfg.ranked.roomSize);
      if (q.length) e.description = q.map((p, n) => `**${n + 1}.** ${p.name}${p.can_host ? ' 🏠' : ''} · ${mins(p)} min`).join('\n');
      return i.reply({ embeds: [e], ephemeral: !isQueueChannel(i.channel) });
    },
    async noshow(i) {
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Only inside a running ranked lobby.');
      const r = await events.serial(() => events.noShow(store.eventByChannel(i.channelId), {
        by: i.user.id, isAdmin: isAdmin(i.member), target: i.options.getUser('player').id }));
      return r.ok ? eph(i, '✅ Done.') : eph(i, r.msg);
    },
    async penalty(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const u = i.options.getUser('player'), amount = i.options.getInteger('amount'), reason = i.options.getString('reason') || '';
      const member = await i.guild.members.fetch(u.id).catch(() => null);
      const r = store.penalize(u.id, member?.displayName ?? u.username, amount, reason, i.user.id, cfg.mmr.start, cfg.mmr.floor ?? 0);
      const txt = `⚖️ **Penalty** for <@${u.id}>: −${r.before - r.after} MMR (${r.before} → **${r.after}**)${reason ? ` · ${reason}` : ''}`;
      await i.reply({ content: txt, allowedMentions: { users: [] } });
      events.bg('announce', () => announce(txt));             // Ergebnis-Kanal + Rangliste aktualisieren
      events.bg('roles', () => roles.syncMany([u.id]));
    },
    async dcpoints(i) {
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Only inside a running ranked lobby.');
      const r = await events.serial(() => events.dcPoints(store.eventByChannel(i.channelId), {
        by: i.user.id, isAdmin: isAdmin(i.member), raceNo: i.options.getInteger('race'), target: i.options.getUser('player').id }));
      return r.ok ? eph(i, '🔌 Done – the new table is in the channel.') : eph(i, r.msg);
    },
    async reseteverything(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const active = store.activeEvents();
      if (active.length) return eph(i, `There are running lobbies (${active.map((e) => e.num).join(', ')}) – close them first with \`/forceclose\`.`);
      const links = !!i.options.getBoolean('links');
      return i.reply({ ephemeral: true, content: `⚠️ **This deletes ALL ranked data**: every player's MMR, rank, stats, race history and finished events` +
        `${links ? ', **and all launcher links** (everyone has to `/link` again)' : ' (launcher links are kept)'}.\nA backup of the database is made first. Are you sure?`,
        components: [{ type: 1, components: [
          { type: 2, style: 4, label: 'Yes, reset everything', custom_id: `reset:${i.user.id}:${links ? 1 : 0}:${Date.now()}` },
          { type: 2, style: 2, label: 'Cancel', custom_id: `reset:${i.user.id}:cancel` }] }] });
    },
    async togglemessageclear(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const on = toggleClear(i.channelId);
      return i.reply({ content: on
        ? '🧹 **Commands only** in this channel: normal messages are deleted (admins may still write). The bot needs "Manage Messages" here.'
        : '💬 Normal messages are allowed in this channel again.' });
    },
    async syncroles(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      await i.deferReply({ ephemeral: true });
      const r = await roles.syncAll();
      return i.editReply(r.error ? `⚠️ ${r.error}` : `🎖️ Roles updated for ${r.done} player(s)${r.failed ? `, ${r.failed} failed (not on the server?)` : ''}.`);
    },
    async mmr(i) {
      const u = i.options.getUser('player') ?? i.user;
      const p = store.player(u.id);
      if (!p) return eph(i, 'No ranked data for this player yet.');
      const st = store.playerStats(u.id);
      const pos = store.q('SELECT COUNT(*)+1 AS n FROM players WHERE mmr > ? AND events > 0').get(p.mmr).n;
      const hist = store.history(u.id, 5).map((h) => `Lobby ${h.num ?? '?'}: ${h.delta >= 0 ? '+' : ''}${h.delta} (place ${h.place ?? '–'})`).join('\n');
      const rk = rankName(p.mmr, cfg.ranks);
      return i.reply({ embeds: [{ color: R.COLOR, title: `🏎️ ${p.name}`, fields: [
        { name: 'MMR', value: `**${p.mmr}**${rk ? ` · ${rk}` : ''}`, inline: true },
        { name: 'Rank', value: p.events ? `#${pos}` : '–', inline: true },
        { name: 'Events', value: `${p.events} (${p.wins} won)`, inline: true },
        { name: 'Races', value: `${st.races || 0} · ${st.wins || 0} wins · avg. place ${st.avg_place ?? '–'} · ${st.dnfs || 0} DNF` },
        { name: 'Recent events', value: hist || '–', inline: true },
        ...(store.penalties(u.id, 3).length ? [{ name: 'Penalties', value: store.penalties(u.id, 3).map((x) =>
          `−${x.before - x.after}${x.reason ? ` · ${x.reason}` : ''} (<t:${Math.floor(x.at / 1000)}:d>)`).join('\n') }] : []),
        { name: 'Best laps', value: st.best.map((b) => `${R.TRACKS[b.track] ?? b.track}: **${R.fmtCs(b.best)}**`).join('\n') || '–', inline: true },
      ] }] });
    },
    async leaderboard(i) {
      return i.reply({ embeds: [R.leaderboardEmbed(store.leaderboard(20), cfg)] });
    },
    async h2h(i) {
      const a = i.options.getUser('a'), b = i.options.getUser('b');
      const r = store.headToHead(a.id, b.id);
      return i.reply({ content: r.races ? `**${a.username}** ${r.a} : ${r.b} **${b.username}** (${r.races} races together)`
        : 'These two have not driven a rated race together yet.', allowedMentions: { users: [] } });
    },
    async track(i) {
      const [ts, vs] = i.options.getString('track').split(':');
      const t = Number(ts), v = vs === '' ? null : Number(vs);
      const r = store.trackRecords(t, v);
      const name = TRACK_CHOICES.find((c) => c.value === `${ts}:${vs}`)?.name ?? R.TRACKS[t];
      return i.reply({ embeds: [{ color: R.COLOR, title: `🗺️ ${name}`, description: `${r.count} rated races\n\n` +
        (r.lap.map((x, n) => `${R.medal(n + 1)} ${x.name} — **${R.fmtCs(x.cs)}**`).join('\n') || '*No laps yet.*') }] });
    },
    async rr(i) {
      const ev = store.eventByChannel(i.channelId);
      if (!ev) return eph(i, 'Only in a ranked lobby channel.');
      if (!ev.races.length) return eph(i, 'No race has been rated in this lobby yet.');
      const n = i.options.getInteger('race') ?? ev.races.length;
      if (n < 1 || n > ev.races.length) return eph(i, `Race 1–${ev.races.length}.`);
      return i.reply({ embeds: [R.resultsEmbed(ev, cfg, n - 1, store.raceResults(ev.races[n - 1].raceId))] });
    },
    async stop(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      if (isQueueChannel(i.channel)) { store.queueClear(); return i.reply('🛑 Queue cleared.'); }
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'There is no queue or running lobby here.');
      await events.serial(() => events.cancel(store.eventByChannel(i.channelId), `by ${name(i)}`));
      return eph(i, 'Event cancelled.');
    },
    async forcestart(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      if (!isQueueChannel(i.channel)) return eph(i, `Only in #${cfg.channels.queue}.`);
      const n = store.queue().length;
      if (n < 2) return eph(i, `A start needs at least 2 players in the queue (currently ${n}).`);
      await i.reply({ content: `▶️ ${name(i)} starts the lobby with ${Math.min(n, cfg.ranked.roomSize)} players` +
        `${n < 4 ? ' (2v2 needs exactly four – it will be FFA)' : ''}.` });
      await startLobby(true);
    },
    async forceclose(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const num = i.options.getInteger('lobby');
      const ev = num ? store.activeEvents().find((e) => e.num === num) : lobbyEvent(i);
      if (!ev) return eph(i, num ? `Lobby ${num} is not running (anymore).` : 'No lobby running here – give the number: `/forceclose lobby:1`.');
      await i.reply({ content: `🛑 Lobby ${ev.num} is being closed without rating.`, ephemeral: ev.channelId !== i.channelId });
      await events.serial(() => events.cancel(store.eventByRc(ev.rc), `closed by ${name(i)}`, 1));
    },
    async editraceamount(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const n = i.options.getInteger('amount');
      const ev = lobbyEvent(i);
      if (ev) {
        const r = await events.serial(() => events.setRaceCount(store.eventByChannel(i.channelId), n));
        return r.ok ? i.reply(`🔢 Lobby ${ev.num}: now **${n} races**.`) : eph(i, r.msg);
      }
      store.setMeta('races', n);
      return i.reply(`🔢 New lobbies now race **${n} races** (running lobbies stay as they are – change it in their channel).`);
    },
    async submit(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Only inside a running ranked lobby.');
      if (!ev.races.length) return eph(i, 'No race driven yet – use `/forceclose` to cancel.');
      await i.deferReply({ ephemeral: true });
      await events.serial(() => events.finalize(store.eventByChannel(i.channelId)));
      return i.editReply('Rated.');
    },
    async closechannel(i) {
      if (!isAdmin(i.member)) return eph(i, ADMINS_ONLY);
      const ev = store.eventByChannel(i.channelId);
      if (!ev) return eph(i, 'This is not a lobby channel.');
      if (!['done', 'cancelled'].includes(ev.status)) return eph(i, 'The lobby is still running – use `/submit` or `/forceclose` first.');
      await i.reply('🧹 Deleting channel …');
      ev.deleteAt = 0; store.saveEvent(ev);
      await events.serial(() => events.tick());
    },
  };
}

module.exports = { definitions, makeHandlers };
