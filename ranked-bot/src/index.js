// RORM Ranked Bot – entry point (discord.js 14, Node >= 22.13)
// Start: npm start   (reads .env: DISCORD_TOKEN, BOT_SECRET; settings in config.json)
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
if (!fs.existsSync(cfgFile)) { console.error('config.json missing – copy config.example.json and fill it in.'); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const TOKEN = process.env.DISCORD_TOKEN, SECRET = process.env.BOT_SECRET;
if (!TOKEN || !SECRET) { console.error('.env missing or incomplete (DISCORD_TOKEN, BOT_SECRET) – see .env.example.'); process.exit(1); }

const store = new Store(path.join(ROOT, 'data', 'ranked.db'));
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
let guild = null;

// ---------------- channels ----------------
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

// Jeder Discord-Aufruf bekommt eine Zeitgrenze: Hängt Discord (Rate-Limit, Störung), geht es trotzdem weiter.
function limit(ms, label, fn) {
  return (...a) => {
    let t;
    const timeout = new Promise((res) => { t = setTimeout(() => { console.warn(`[discord] ${label} > ${ms / 1000} s – weiter ohne Antwort`); res(null); }, ms); });
    return Promise.race([Promise.resolve().then(() => fn(...a)), timeout]).finally(() => clearTimeout(t));
  };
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
    // EIN Aufruf für alle Spieler (früher je Spieler einer -> Discord-Rate-Limit, Minuten Wartezeit)
    const ch = await client.channels.fetch(chId).catch(() => null);
    if (!ch) return;
    const list = ch.permissionOverwrites.cache.map((ow) => {
      const o = { id: ow.id, type: ow.type, allow: ow.allow.bitfield, deny: ow.deny.bitfield };
      if (ow.type === 1 && ow.id !== client.user.id) {
        o.allow &= ~PermissionFlagsBits.SendMessages; o.deny |= PermissionFlagsBits.SendMessages;
      }
      return o;
    });
    await ch.permissionOverwrites.set(list, 'Ranked-Event beendet');
  },
  async remove(chId) { const ch = await client.channels.fetch(chId).catch(() => null); if (ch) await ch.delete('Ranked event finished'); },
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
    await u?.send(`✅ Your launcher${gameName ? ` (driver **${gameName}**)` : ''} is now linked to your Discord account. ` +
      `Join the ranked queue in #${cfg.channels.queue} with \`/c\`.`).catch(() => {});
  },
};

for (const [k, ms] of Object.entries({ send: 15000, edit: 15000, lock: 20000, remove: 20000, results: 15000, refreshLeaderboard: 20000, notifyLinked: 10000 })) {
  io[k] = limit(ms, k, io[k]);
}
const events = new EventManager({ store, io, cfg });

// queue: once there are enough players, the first N go into a new lobby (/forcestart: right away from 2 players)
async function startLobby(force = false) {
  return events.serial(async () => {
    const q = store.queue();
    if (q.length < (force ? 2 : cfg.ranked.roomSize)) return;
    const lineup = q.slice(0, cfg.ranked.roomSize);
    for (const p of lineup) store.queueRemove(p.discord_id);
    const ev = await events.create(lineup);
    await sendTo(cfg.channels.queue, { content: `🔔 **Lobby ${ev.num}** is full: ${lineup.map((p) => `<@${p.discord_id}>`).join(' ')} → <#${ev.channelId}>`,
      embeds: [R.queueEmbed(store.queue(), cfg.ranked.roomSize)], allowedMentions: { users: lineup.map((p) => p.discord_id) } });
  });
}
const queueChanged = () => startLobby(false);

const handlers = makeHandlers({ store, events, cfg, isAdmin, isQueueChannel, queueChanged, startLobby });

client.once(Events.ClientReady, async () => {
  guild = await client.guilds.fetch(cfg.guildId);
  await guild.channels.fetch(); await guild.roles.fetch();
  console.log(`Logged in as ${client.user.tag} on "${guild.name}"`);
  await new REST({ version: '10' }).setToken(TOKEN).put(Routes.applicationGuildCommands(cfg.clientId, cfg.guildId), { body: definitions(cfg) });
  new LobbyLink({ url: cfg.lobbyUrl, secret: SECRET, store, events }).start();
  let ticking = false;
  setInterval(async () => {
    if (ticking) return;                    // vorheriger Takt hängt noch -> nicht stapeln
    ticking = true;
    try { await events.serial(() => events.tick()); } finally { ticking = false; }
    const gone = store.queueExpire(Date.now() - cfg.ranked.queueTimeoutMinutes * 60000);
    if (gone.length) await sendTo(cfg.channels.queue, { content: `⌛ Removed from the queue after ${cfg.ranked.queueTimeoutMinutes} minutes: ${gone.map((id) => `<@${id}>`).join(' ')}`,
      allowedMentions: { users: [] } }).catch(() => {});
  }, 5000);
});

client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand()) return await handlers[i.commandName]?.(i);
    if (i.isButton() && i.customId.startsWith('pkg:')) {
      const [, id, n] = i.customId.split(':');
      const r = await events.serial(() => events.votePackage(Number(id), i.user.id, Number(n)));
      return i.reply({ content: r.ok ? `Your vote: **Package ${Number(n) + 1}**` : r.msg, ephemeral: true });
    }
    if (i.isButton() && i.customId.startsWith('vote:')) {
      const [, id, fmt] = i.customId.split(':');
      const r = await events.serial(() => events.vote(Number(id), i.user.id, fmt));
      return i.reply({ content: r.ok ? `Your vote: **${fmt}**` : r.msg, ephemeral: true });
    }
  } catch (e) {
    console.error(e);
    const msg = { content: 'Something went wrong while running this command.', ephemeral: true };
    (i.replied || i.deferred ? i.followUp(msg) : i.reply(msg)).catch(() => {});
  }
});

client.login(TOKEN);
