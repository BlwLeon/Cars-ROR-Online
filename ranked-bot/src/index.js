// RORM Ranked Bot – entry point (discord.js 14, Node >= 22.13)
// Start: npm start   (reads .env: DISCORD_TOKEN, BOT_SECRET; settings in config.json)
const path = require('path');
const fs = require('fs');
const { Client, Events, GatewayIntentBits, ChannelType, PermissionFlagsBits, REST, Routes } = require('discord.js');
const { Store } = require('./store');
const { EventManager } = require('./events');
const { LobbyLink } = require('./lobbyLink');
const { definitions, makeHandlers } = require('./commands');
const { makeRoles } = require('./roles');
const R = require('./render');

const ROOT = path.join(__dirname, '..');
const cfgFile = path.join(ROOT, 'config.json');
if (!fs.existsSync(cfgFile)) { console.error('config.json missing – copy config.example.json and fill it in.'); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const TOKEN = process.env.DISCORD_TOKEN, SECRET = process.env.BOT_SECRET;
if (!TOKEN || !SECRET) { console.error('.env missing or incomplete (DISCORD_TOKEN, BOT_SECRET) – see .env.example.'); process.exit(1); }

const store = new Store(path.join(ROOT, 'data', 'ranked.db'));
let client = null;           // wird in boot() angelegt (mit/ohne "Server Members Intent")
let guild = null;
const roles = makeRoles({ getGuild: () => guild, store, cfg });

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
    await roles.sync(id).catch((e) => console.warn('[roles]', e?.message ?? e));
  },
  async syncRoles(ids) { await roles.syncMany(ids); },
};

for (const [k, ms] of Object.entries({ syncRoles: 60000, send: 15000, edit: 15000, lock: 20000, remove: 20000, results: 15000, refreshLeaderboard: 20000, notifyLinked: 10000 })) {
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

// /reseteverything (nach Bestätigung): offene Lobby-Kanäle löschen, Datenbank leeren, Rollen zurück auf Placement
async function resetEverything(links) {
  if (store.activeEvents().length) return { ok: false, msg: 'There are running lobbies – `/forceclose` them first.' };
  for (const ch of store.openLobbyChannels()) events.bg('remove', () => io.remove(ch));
  const r = store.resetAll(path.join(ROOT, 'data'), { links });
  console.log(`[reset] alles zurückgesetzt (Verknüpfungen ${links ? 'gelöscht' : 'behalten'}), Backup: ${r.backup}`);
  events.bg('leaderboard', () => io.refreshLeaderboard());
  events.bg('roles', () => roles.syncMany(r.ids));
  return { ok: true, n: r.ids.length };
}

// ---- Nur-Befehle-Kanäle: normale Nachrichten werden gelöscht (/togglemessageclear schaltet je Kanal um) ----
// Gespeichert als Kanal-IDs in meta 'clear_channels'; beim ersten Start aus config.json channels.commandOnly (Namen/IDs).
function clearChannels() {
  const v = store.getMeta('clear_channels');
  if (v) return new Set(JSON.parse(v));
  const ids = (cfg.channels.commandOnly || []).map((n) => (guild.channels.cache.get(n) || byName(n))?.id).filter(Boolean);
  store.setMeta('clear_channels', JSON.stringify(ids));
  return new Set(ids);
}
function toggleClear(chId) {
  const s = clearChannels();
  const on = !s.has(chId);
  if (on) s.add(chId); else s.delete(chId);
  store.setMeta('clear_channels', JSON.stringify([...s]));
  return on;
}
const lastHint = new Map();
async function onMessage(m) {
  if (!guild || m.guildId !== guild.id || m.author?.bot || m.system || m.webhookId) return;
  if (!clearChannels().has(m.channelId)) return;
  if (cfg.channels.commandOnlyAllowAdmins !== false && isAdmin(m.member)) return;
  await m.delete().catch((e) => console.warn('[clear]', e?.code === 50013 ? 'Bot braucht "Nachrichten verwalten" in diesem Kanal' : e?.message));
  const t = lastHint.get(m.author.id) || 0;             // Hinweis höchstens einmal pro Minute und Person, verschwindet nach 8 s
  if (Date.now() - t < 60000) return;
  lastHint.set(m.author.id, Date.now());
  const hint = await m.channel.send({ content: `<@${m.author.id}> only commands work here – e.g. \`/c\`, \`/d\`, \`/queue\`, \`/link\`.`,
    allowedMentions: { users: [m.author.id] } }).catch(() => null);
  if (hint) setTimeout(() => hint.delete().catch(() => {}), 8000);
}

// Strafen öffentlich im Ergebnis-Kanal, danach Rangliste neu
async function announce(text) {
  if (text) await sendTo(cfg.channels.results, { content: text, allowedMentions: { users: [] } }).catch(() => {});
  await io.refreshLeaderboard();
}

const handlers = makeHandlers({ store, events, cfg, isAdmin, isQueueChannel, queueChanged, startLobby, roles, resetEverything, announce, toggleClear });

function setup(client) {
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
    // Queue: nach queueReminderMinutes erinnern (Knopf "Stay"), nach queueTimeoutMinutes automatisch /d
    const remindMin = cfg.ranked.queueReminderMinutes ?? 30, outMin = cfg.ranked.queueTimeoutMinutes ?? 35;
    const nudge = store.queueRemind(Date.now() - remindMin * 60000);
    if (nudge.length) await sendTo(cfg.channels.queue, {
      content: `⏰ ${nudge.map((id) => `<@${id}>`).join(' ')} you have been in the queue for ${remindMin} minutes. ` +
        `Still there? Click **Stay** (or type \`/c\`) – otherwise you are removed <t:${Math.floor((Date.now() + (outMin - remindMin) * 60000) / 1000)}:R>.`,
      components: [{ type: 1, components: [{ type: 2, style: 3, label: 'Stay in queue', custom_id: 'stay' }] }],
      allowedMentions: { users: nudge } }).catch(() => {});
    const gone = store.queueExpire(Date.now() - outMin * 60000);
    if (gone.length) await sendTo(cfg.channels.queue, { content: `⌛ Removed from the queue after ${outMin} minutes without reaction: ${gone.map((id) => `<@${id}>`).join(' ')}`,
      embeds: [R.queueEmbed(store.queue(), cfg.ranked.roomSize)], allowedMentions: { users: [] } }).catch(() => {});
  }, 5000);
});

client.on('interactionCreate', async (i) => {
  try {
    if (i.isButton() && i.customId.startsWith('reset:')) {
      const [, uid, mode, ts] = i.customId.split(':');
      if (uid !== i.user.id || !isAdmin(i.member)) return i.reply({ content: 'Not your confirmation.', ephemeral: true });
      if (mode === 'cancel') return i.update({ content: 'Cancelled – nothing was deleted.', components: [] });
      if (Date.now() - Number(ts) > 60000) return i.update({ content: 'Confirmation expired – run `/reseteverything` again.', components: [] });
      const r = await events.serial(() => resetEverything(mode === '1'));
      return i.update({ content: r.ok ? `🧹 **Everything reset.** ${r.n} player(s) are back to placement. A backup is in the bot's data folder.` : r.msg, components: [] });
    }
    if (i.isButton() && i.customId === 'stay') {
      return i.reply({ ephemeral: true, content: store.queueTouch(i.user.id)
        ? `👍 You stay in the queue (next reminder in ${cfg.ranked.queueReminderMinutes ?? 30} minutes).`
        : 'You are not in the queue (anymore) – join again with `/c`.' });
    }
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

client.on('guildMemberAdd', (m) => { if (m.guild.id === cfg.guildId) roles.onJoin(m); });
client.on('messageCreate', (m) => { onMessage(m).catch((e) => console.warn('[clear]', e?.message ?? e)); });
}

// Neue Mitglieder automatisch "Placement": braucht den "Server Members Intent" (Discord Developer Portal -> Bot).
// Ist er dort nicht eingeschaltet, startet der Bot ohne diese Funktion statt gar nicht.
async function boot() {
  const members = cfg.roles?.enabled !== false && cfg.roles?.autoPlacementOnJoin !== false;
  const make = (withMembers) => {
    const base = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages];     // GuildMessages: Nur-Befehle-Kanäle (nicht privilegiert)
    client = new Client({ intents: withMembers ? [...base, GatewayIntentBits.GuildMembers] : base });
    setup(client);
  };
  make(members);
  try { await client.login(TOKEN); }
  catch (e) {
    if (!members || !/disallowed intents/i.test(String(e?.message))) throw e;
    console.warn('[roles] "Server Members Intent" ist im Developer Portal aus -> neue Mitglieder bekommen Placement erst bei /link. ' +
      'Einschalten: discord.com/developers -> App -> Bot -> Privileged Gateway Intents -> Server Members Intent.');
    client.destroy(); make(false); await client.login(TOKEN);
  }
}
boot().catch((e) => { console.error(e); process.exit(1); });
