// Rang-Rollen in Discord: Placement (noch nicht eingestuft) bzw. Bronze … Diamond nach MMR.
// Rollen werden per Name gefunden (config.json: ranks[].role, roles.placement). Der Bot braucht "Rollen verwalten"
// und seine eigene Rolle muss in der Rollenliste ÜBER diesen Rollen stehen.
function makeRoles({ getGuild, store, cfg }) {
  const rc = cfg.roles || {};
  const enabled = rc.enabled !== false;
  const placement = rc.placement || 'Placement';
  const rankRoles = (cfg.ranks || []).map((r) => r.role || String(r.name).replace(/^[^\p{L}]+/u, '').trim());
  const managed = [...rankRoles, placement];
  const warned = new Set();
  const find = (name) => {
    const r = getGuild().roles.cache.find((x) => x.name.toLowerCase() === String(name).toLowerCase()) || null;
    if (!r && !warned.has(name)) { warned.add(name); console.warn(`[roles] Rolle "${name}" gibt es auf dem Server nicht – wird übersprungen`); }
    return r;
  };
  /** Name der Rolle, die ein Spieler haben soll */
  function wanted(id) {
    const p = store.player(id);
    if (!p || p.events < (rc.placementEvents ?? 1)) return placement;
    let name = rankRoles[0];
    (cfg.ranks || []).forEach((r, i) => { if (p.mmr >= r.min) name = rankRoles[i]; });
    return name;
  }
  async function sync(id) {
    if (!enabled) return 'off';
    const m = await getGuild().members.fetch(id).catch(() => null);
    if (!m) return 'missing';
    const want = find(wanted(id));
    const drop = managed.map(find).filter((r) => r && r.id !== want?.id && m.roles.cache.has(r.id));
    if (drop.length) await m.roles.remove(drop, 'Ranked: Rang geändert');
    if (want && !m.roles.cache.has(want.id)) await m.roles.add(want, 'Ranked: Rang');
    return 'ok';
  }
  async function syncMany(ids) {
    let done = 0, failed = 0, error = null;
    for (const id of new Set(ids)) {
      try { (await sync(id)) === 'ok' ? done++ : failed++; }
      catch (e) {
        failed++;
        if (e?.code === 50013) error = 'Missing permission: give the bot "Manage Roles" and move its role ABOVE the rank roles.';
        console.warn('[roles]', e?.message ?? e);
      }
    }
    return { done, failed, error };
  }
  return {
    sync, syncMany,
    syncAll: () => syncMany([...store.allPlayerIds(), ...store.linkedIds()]),
    async onJoin(member) {
      if (!enabled || rc.autoPlacementOnJoin === false) return;
      const r = find(placement);
      if (r) await member.roles.add(r, 'Ranked: neues Mitglied').catch((e) => console.warn('[roles]', e?.message ?? e));
    },
  };
}
module.exports = { makeRoles };
