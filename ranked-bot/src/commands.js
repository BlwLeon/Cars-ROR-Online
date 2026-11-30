// Slash-Befehle und ihre Handler.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const R = require('./render');
const { rankName } = require('./mmr');

const TRACK_CHOICES = Object.entries(R.TRACKS).map(([v, name]) => ({ name, value: Number(v) }));

function definitions(cfg) {
  return [
    new SlashCommandBuilder().setName('link').setDescription('Launcher mit deinem Discord-Konto verknüpfen (Code für den Launcher)'),
    new SlashCommandBuilder().setName('c').setDescription('Der Ranked-Queue beitreten'),
    new SlashCommandBuilder().setName('ch').setDescription('Queue beitreten und hosten können (in der Lobby: als Host melden)'),
    new SlashCommandBuilder().setName('d').setDescription('Die Ranked-Queue verlassen'),
    new SlashCommandBuilder().setName('table').setDescription('Aktuelle Tabelle dieser Lobby anzeigen'),
    new SlashCommandBuilder().setName('edittable').setDescription('Tabelle korrigieren (falscher Platz, Verbindungsabbruch, fehlendes Rennen)')
      .addIntegerOption((o) => o.setName('rennen').setDescription('Nummer des Rennens (nicht erfasstes Rennen: nächste Nummer)').setRequired(true).setMinValue(1).setMaxValue(30))
      .addUserOption((o) => o.setName('spieler').setDescription('Welcher Fahrer').setRequired(true))
      .addIntegerOption((o) => o.setName('platz').setDescription('Richtiger Platz (0 = gar nicht im Rennen, z. B. Verbindung verloren)').setRequired(true).setMinValue(0).setMaxValue(cfg.ranked.roomSize)),
    new SlashCommandBuilder().setName('mmr').setDescription('MMR und Statistik eines Spielers')
      .addUserOption((o) => o.setName('spieler').setDescription('Spieler (leer = du)')),
    new SlashCommandBuilder().setName('leaderboard').setDescription('Ranked-Rangliste'),
    new SlashCommandBuilder().setName('h2h').setDescription('Direktvergleich zweier Fahrer (Rennen)')
      .addUserOption((o) => o.setName('a').setDescription('Fahrer A').setRequired(true))
      .addUserOption((o) => o.setName('b').setDescription('Fahrer B').setRequired(true)),
    new SlashCommandBuilder().setName('track').setDescription('Schnellste Runden einer Strecke')
      .addIntegerOption((o) => o.setName('strecke').setDescription('Strecke').setRequired(true).addChoices(...TRACK_CHOICES)),
    new SlashCommandBuilder().setName('stop').setDescription('Admin: Queue leeren bzw. das Event dieser Lobby abbrechen (ohne Wertung)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('forcestart').setDescription('Admin: Lobby sofort mit den Spielern in der Queue starten (mind. 2)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('forceclose').setDescription('Admin: Ranked-Runde sofort beenden, ohne MMR-Wertung (Kanal wird gelöscht)')
      .addIntegerOption((o) => o.setName('lobby').setDescription('Nummer der Lobby (leer = dieser Kanal)').setMinValue(1))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('editraceamount').setDescription('Admin: Anzahl der Rennen ändern (in einer Lobby: nur diese, sonst für neue Lobbys)')
      .addIntegerOption((o) => o.setName('anzahl').setDescription('Rennen pro Event').setRequired(true).setMinValue(1).setMaxValue(30))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('submit').setDescription('Admin: Tabelle sofort werten (ohne Korrekturfrist, mit den bisherigen Rennen)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('closechannel').setDescription('Admin: Kanal einer beendeten Lobby sofort löschen')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  ].map((c) => c.setDMPermission(false).toJSON());
}

function makeHandlers({ store, events, cfg, isAdmin, isQueueChannel, queueChanged, startLobby }) {
  const name = (i) => i.member?.displayName ?? i.user.globalName ?? i.user.username;
  const eph = (i, content) => i.reply({ content, ephemeral: true });
  const lobbyEvent = (i) => {
    const ev = store.eventByChannel(i.channelId);
    return ev && !['done', 'cancelled'].includes(ev.status) ? ev : null;
  };

  async function join(i, canHost) {
    if (!isQueueChannel(i.channel)) {
      const ev = lobbyEvent(i);
      if (canHost && ev) {                                   // /ch in einer Lobby: als Host melden
        const r = await events.serial(() => events.volunteerHost(store.eventByChannel(i.channelId), i.user.id));
        return r.ok ? i.reply({ content: `🏠 ${name(i)} hostet.` }) : eph(i, r.msg);
      }
      return eph(i, `Die Queue läuft in #${cfg.channels.queue}.`);
    }
    if (!store.macsOf(i.user.id).length) {
      return eph(i, 'Du bist noch nicht verknüpft: `/link` eingeben und den Code im Launcher unter *Profil → Discord* eintragen.');
    }
    const active = events.activeFor(i.user.id);
    if (active) return eph(i, `Du spielst gerade in Lobby ${active.num} (<#${active.channelId}>).`);
    const isNew = store.queueAdd(i.user.id, name(i), canHost);
    const q = store.queue();
    await i.reply({ content: `${name(i)}: ${isNew ? '✅ in der Queue' : canHost ? '🏠 kann jetzt hosten' : 'du bist schon in der Queue'}`,
      embeds: [R.queueEmbed(q, cfg.ranked.roomSize)] });
    await queueChanged();
  }

  return {
    async link(i) {
      const code = store.newLinkCode(i.user.id, cfg.ranked.linkCodeMinutes);
      const n = store.macsOf(i.user.id).length;
      return eph(i, `🔗 Dein Code: **\`${code}\`** (gültig ${cfg.ranked.linkCodeMinutes} Minuten)\n` +
        'Launcher → *Profil* → *Discord (Ranked)*: Code eintragen → **Verknüpfen**.' +
        (n ? `\n*Bereits verknüpfte PCs: ${n}. Ein weiterer PC wird zusätzlich verknüpft.*` : ''));
    },
    c: (i) => join(i, false),
    ch: (i) => join(i, true),
    async d(i) {
      if (!isQueueChannel(i.channel)) return eph(i, `Die Queue läuft in #${cfg.channels.queue}.`);
      if (!store.queueRemove(i.user.id)) return eph(i, 'Du bist nicht in der Queue.');
      return i.reply({ content: `${name(i)}: ausgetragen.`, embeds: [R.queueEmbed(store.queue(), cfg.ranked.roomSize)] });
    },
    async table(i) {
      const ev = store.eventByChannel(i.channelId);
      if (!ev || !ev.format) return eph(i, 'Hier läuft keine Ranked-Lobby (oder das Format steht noch nicht fest).');
      return i.reply({ embeds: [R.tableEmbed(ev, cfg)] });
    },
    async edittable(i) {
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Nur in einer laufenden Ranked-Lobby.');
      const r = await events.serial(() => events.editTable(store.eventByChannel(i.channelId), {
        by: i.user.id, isAdmin: isAdmin(i.member), raceNo: i.options.getInteger('rennen'),
        target: i.options.getUser('spieler').id, place: i.options.getInteger('platz') }));
      return r.ok ? eph(i, '✏️ Geändert – die neue Tabelle steht im Kanal.') : eph(i, r.msg);
    },
    async mmr(i) {
      const u = i.options.getUser('spieler') ?? i.user;
      const p = store.player(u.id);
      if (!p) return eph(i, 'Noch keine Ranked-Daten zu diesem Spieler.');
      const st = store.playerStats(u.id);
      const pos = store.q('SELECT COUNT(*)+1 AS n FROM players WHERE mmr > ? AND events > 0').get(p.mmr).n;
      const hist = store.history(u.id, 5).map((h) => `Lobby ${h.num ?? '?'}: ${h.delta >= 0 ? '+' : ''}${h.delta} (Platz ${h.place ?? '–'})`).join('\n');
      return i.reply({ embeds: [{ color: R.COLOR, title: `🏎️ ${p.name}`, fields: [
        { name: 'MMR', value: `**${p.mmr}**${rankName(p.mmr, cfg.ranks) ? ` · ${rankName(p.mmr, cfg.ranks)}` : ''}`, inline: true },
        { name: 'Rang', value: p.events ? `#${pos}` : '–', inline: true },
        { name: 'Events', value: `${p.events} (${p.wins} gewonnen)`, inline: true },
        { name: 'Rennen', value: `${st.races || 0} · ${st.wins || 0} Siege · Ø Platz ${st.avg_place ?? '–'} · ${st.dnfs || 0} DNF` },
        { name: 'Letzte Events', value: hist || '–', inline: true },
        { name: 'Beste Runden', value: st.best.map((b) => `${R.TRACKS[b.track] ?? b.track}: **${R.fmtCs(b.best)}**`).join('\n') || '–', inline: true },
      ] }] });
    },
    async leaderboard(i) {
      return i.reply({ embeds: [R.leaderboardEmbed(store.leaderboard(20), cfg)] });
    },
    async h2h(i) {
      const a = i.options.getUser('a'), b = i.options.getUser('b');
      const r = store.headToHead(a.id, b.id);
      return i.reply({ content: r.races ? `**${a.username}** ${r.a} : ${r.b} **${b.username}** (${r.races} gemeinsame Rennen)`
        : 'Die beiden sind noch keine gewerteten Rennen zusammen gefahren.', allowedMentions: { users: [] } });
    },
    async track(i) {
      const t = i.options.getInteger('strecke');
      const r = store.trackRecords(t);
      return i.reply({ embeds: [{ color: R.COLOR, title: `🗺️ ${R.TRACKS[t]}`, description: `${r.count} gewertete Rennen\n\n` +
        (r.lap.map((x, n) => `${R.medal(n + 1)} ${x.name} — **${R.fmtCs(x.cs)}**`).join('\n') || '*Noch keine Runden.*') }] });
    },
    async stop(i) {
      if (!isAdmin(i.member)) return eph(i, 'Nur für Admins.');
      if (isQueueChannel(i.channel)) { store.queueClear(); return i.reply('🛑 Queue geleert.'); }
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Hier gibt es weder Queue noch laufende Lobby.');
      await events.serial(() => events.cancel(store.eventByChannel(i.channelId), `von ${name(i)}`));
      return eph(i, 'Event abgebrochen.');
    },
    async forcestart(i) {
      if (!isAdmin(i.member)) return eph(i, 'Nur für Admins.');
      if (!isQueueChannel(i.channel)) return eph(i, `Nur in #${cfg.channels.queue}.`);
      const n = store.queue().length;
      if (n < 2) return eph(i, `Für einen Start braucht es mindestens 2 Spieler in der Queue (gerade ${n}).`);
      await i.reply({ content: `▶️ ${name(i)} startet die Lobby mit ${Math.min(n, cfg.ranked.roomSize)} Spielern` +
        `${n < 4 ? ' (2v2 geht nur zu viert – es wird FFA)' : ''}.` });
      await startLobby(true);
    },
    async forceclose(i) {
      if (!isAdmin(i.member)) return eph(i, 'Nur für Admins.');
      const num = i.options.getInteger('lobby');
      const ev = num ? store.activeEvents().find((e) => e.num === num) : lobbyEvent(i);
      if (!ev) return eph(i, num ? `Lobby ${num} läuft nicht (mehr).` : 'Hier läuft keine Lobby – Nummer angeben: `/forceclose lobby:1`.');
      await i.reply({ content: `🛑 Lobby ${ev.num} wird ohne Wertung beendet.`, ephemeral: ev.channelId !== i.channelId });
      await events.serial(() => events.cancel(store.eventByRc(ev.rc), `von ${name(i)} beendet`, 1));
    },
    async editraceamount(i) {
      if (!isAdmin(i.member)) return eph(i, 'Nur für Admins.');
      const n = i.options.getInteger('anzahl');
      const ev = lobbyEvent(i);
      if (ev) {
        const r = await events.serial(() => events.setRaceCount(store.eventByChannel(i.channelId), n));
        return r.ok ? i.reply(`🔢 Lobby ${ev.num}: jetzt **${n} Rennen**.`) : eph(i, r.msg);
      }
      store.setMeta('races', n);
      return i.reply(`🔢 Neue Lobbys fahren ab jetzt **${n} Rennen** (laufende Lobbys bleiben, wie sie sind – dort im Kanal ändern).`);
    },
    async submit(i) {
      if (!isAdmin(i.member)) return eph(i, 'Nur für Admins.');
      const ev = lobbyEvent(i);
      if (!ev) return eph(i, 'Nur in einer laufenden Ranked-Lobby.');
      if (!ev.races.length) return eph(i, 'Noch kein Rennen gefahren – zum Abbrechen `/forceclose`.');
      await i.deferReply({ ephemeral: true });
      await events.serial(() => events.finalize(store.eventByChannel(i.channelId)));
      return i.editReply('Gewertet.');
    },
    async closechannel(i) {
      if (!isAdmin(i.member)) return eph(i, 'Nur für Admins.');
      const ev = store.eventByChannel(i.channelId);
      if (!ev) return eph(i, 'Das ist kein Lobby-Kanal.');
      if (!['done', 'cancelled'].includes(ev.status)) return eph(i, 'Die Lobby läuft noch – erst `/submit` oder `/forceclose`.');
      await i.reply('🧹 Kanal wird gelöscht …');
      ev.deleteAt = 0; store.saveEvent(ev);
      await events.serial(() => events.tick());
    },
  };
}

module.exports = { definitions, makeHandlers };
