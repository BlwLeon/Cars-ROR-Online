// RORM Ranked-Bot – Einstiegspunkt (discord.js 14, Node >= 22.13)
// Start: npm start   (liest .env: DISCORD_TOKEN, BOT_SECRET; Einstellungen in config.json)
const path = require('path');
const fs = require('fs');
const { Client, Events, GatewayIntentBits, ChannelType, PermissionFlagsBits, REST, Routes } = require('discord.js');
const { Store } = require('./store');
const { EventManager } = require('./events');
const { LobbyLink } = require('./lobbyLink');
const { definitions, makeHandlers } = require('./commands');
const R = require('./render');

const ROOT = path.join(__dirname, '..');
const cfgFile = path.join(ROOT, 'config.json');
if (!fs.existsSync(cfgFile)) { console.error('config.json fehlt – config.example.json kopieren und ausfüllen.'); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const TOKEN = process.env.DISCORD_TOKEN, SECRET = process.env.BOT_SECRET;
if (!TOKEN || !SECRET) { console.error('.env fehlt oder unvollständig (DISCORD_TOKEN, BOT_SECRET) – siehe .env.example.'); process.exit(1); }

const store = new Store(path.join(ROOT, 'data', 'ranked.db'));
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
let guild = null;

// ---------------- Kanäle ----------------
const byName = (n, type = ChannelType.GuildText) => guild.channels.cache.find((c) => c.type === type && c.name === n) || null;
const isQueueChannel = (ch) => !!ch && (ch.id === cfg.channels.queue || ch.name === cfg.channels.queue);
const adminRoleIds = () => guild.roles.cache.filter((r) => (cfg.adminRoles || []).includes(r.name)).map((r) => r.id);
const isAdmin = (member) => !!member && (member.permissions?.has?.(PermissionFlagsBits.Administrator) ||
  adminRoleIds().some((id) => member.roles?.cache?.has(id)));

async function category() {
  let cat = byName(cfg.channels.lobbyCategory, ChannelType.GuildCategory);
  if (!cat) cat = await guild.channels.create({ name: cfg.channels.lobbyCategory, type: ChannelType.GuildCategory });
  return cat;
}
async function sendTo(chName, payload) {
  const ch = byName(chName) || (cfg.channels[chName] && guild.channels.cache.get(cfg.channels[chName]));
  return ch ? ch.send(payload) : null;
}

const io = {
  async createLobby(num, lineup) {
    const me = client.user.id;
    const W = [PermissionFlagsBits.SendMessages];
    const ch = await guild.channels.create({
      name: `lobby-${num}`, type: ChannelType.GuildText, parent: (await category()).id,
      topic: `Ranked Lobby ${num}: ${lineup.map((p) => p.name).join(', ')}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel], deny: [...W, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.AddReactions] },
        { id: me, allow: [PermissionFlagsBits.ViewChannel, ...W, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels] },
        ...lineup.map((p) => ({ id: p.id, allow: [...W, PermissionFlagsBits.AddReactions] })),
        ...adminRoleIds().map((id) => ({ id, allow: W })),
      ],
    });
    return ch.id;
  },
  async send(chId, payload) { const ch = await client.channels.fetch(chId).catch(() => null); const m = ch && await ch.send(payload); return m?.id ?? null; },
  async edit(chId, msgId, payload) {
    const ch = await client.channels.fetch(chId).catch(() => null);
    const m = ch && msgId && await ch.messages.fetch(msgId).catch(() => null);
    if (m) await m.edit(payload).catch(console.error);
  },
  async lock(chId) {
    const ch = await client.channels.fetch(chId).catch(() => null);
    if (!ch) return;
    for (const ow of ch.permissionOverwrites.cache.values()) {
      if (ow.type === 1 && ow.id !== client.user.id) await ch.permissionOverwrites.edit(ow.id, { SendMessages: false }).catch(() => {});
    }
  },
  async remove(chId) { const ch = await client.channels.fetch(chId).catch(() => null); if (ch) await ch.delete('Ranked-Event beendet'); },
  async results(payload) { await sendTo(cfg.channels.results, payload).catch(console.error); },
  async refreshLeaderboard() {
    const payload = { embeds: [R.leaderboardEmbed(store.leaderboard(25), cfg)] };
    const ch = byName(cfg.channels.leaderboard);
    if (ch) {
      const id = store.getMeta('leaderboard_msg');
      const m = id && await ch.messages.fetch(id).catch(() => null);
      if (m) await m.edit(payload).catch(console.error);
      else { const sent = await ch.send(payload).catch(console.error); if (sent) store.setMeta('leaderboard_msg', sent.id); }
    }
    try { store.exportPublic(cfg.export?.publicJson && path.join(ROOT, cfg.export.publicJson), cfg.ranks); } catch (e) { console.warn('export:', e.message); }
  },
  async userName(id) { const m = await guild.members.fetch(id).catch(() => null); return m?.displayName ?? m?.user?.username ?? ''; },
  async notifyLinked(id, gameName) {
    const u = await client.users.fetch(id).catch(() => null);
    await u?.send(`✅ Dein Launcher${gameName ? ` (Fahrer **${gameName}**)` : ''} ist jetzt mit deinem Discord-Konto verknüpft. ` +
      `Du kannst in #${cfg.channels.queue} mit \`/c\` in die Ranked-Queue.`).catch(() => {});
  },
};

const events = new EventManager({ store, io, cfg });

// Queue: sobald genug Spieler da sind, die ersten N in eine neue Lobby (/forcestart: ab 2 Spielern sofort)
async function startLobby(force = false) {
  return events.serial(async () => {
    const q = store.queue();
    if (q.length < (force ? 2 : cfg.ranked.roomSize)) return;
    const lineup = q.slice(0, cfg.ranked.roomSize);
    for (const p of lineup) store.queueRemove(p.discord_id);
    const ev = await events.create(lineup);
    await sendTo(cfg.channels.queue, { content: `🔔 **Lobby ${ev.num}** ist voll: ${lineup.map((p) => `<@${p.discord_id}>`).join(' ')} → <#${ev.channelId}>`,
      embeds: [R.queueEmbed(store.queue(), cfg.ranked.roomSize)], allowedMentions: { users: lineup.map((p) => p.discord_id) } });
  });
}
const queueChanged = () => startLobby(false);

const handlers = makeHandlers({ store, events, cfg, isAdmin, isQueueChannel, queueChanged, startLobby });

client.once(Events.ClientReady, async () => {
  guild = await client.guilds.fetch(cfg.guildId);
  await guild.channels.fetch(); await guild.roles.fetch();
  console.log(`Eingeloggt als ${client.user.tag} auf „${guild.name}“`);
  await new REST({ version: '10' }).setToken(TOKEN).put(Routes.applicationGuildCommands(cfg.clientId, cfg.guildId), { body: definitions(cfg) });
  new LobbyLink({ url: cfg.lobbyUrl, secret: SECRET, store, events }).start();
  setInterval(async () => {
    await events.serial(() => events.tick());
    const gone = store.queueExpire(Date.now() - cfg.ranked.queueTimeoutMinutes * 60000);
    if (gone.length) await sendTo(cfg.channels.queue, { content: `⌛ Nach ${cfg.ranked.queueTimeoutMinutes} Minuten aus der Queue genommen: ${gone.map((id) => `<@${id}>`).join(' ')}`,
      allowedMentions: { users: [] } }).catch(() => {});
  }, 5000);
});

client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand()) return await handlers[i.commandName]?.(i);
    if (i.isButton() && i.customId.startsWith('pkg:')) {
      const [, id, n] = i.customId.split(':');
      const r = await events.serial(() => events.votePackage(Number(id), i.user.id, Number(n)));
      return i.reply({ content: r.ok ? `Deine Stimme: **Paket ${Number(n) + 1}**` : r.msg, ephemeral: true });
    }
    if (i.isButton() && i.customId.startsWith('vote:')) {
      const [, id, fmt] = i.customId.split(':');
      const r = await events.serial(() => events.vote(Number(id), i.user.id, fmt));
      return i.reply({ content: r.ok ? `Deine Stimme: **${fmt}**` : r.msg, ephemeral: true });
    }
  } catch (e) {
    console.error(e);
    const msg = { content: 'Beim Ausführen ist ein Fehler aufgetreten.', ephemeral: true };
    (i.replied || i.deferred ? i.followUp(msg) : i.reply(msg)).catch(() => {});
  }
});

client.login(TOKEN);
