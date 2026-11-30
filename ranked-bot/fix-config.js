// config.json auf den aktuellen Stand bringen: Start-MMR 1000, Ränge + Rollen, Punkte 15/11/7/2, keine doppelten Strecken,
// alle Strecken des Pools.
// Aufruf (Bot vorher stoppen):  node fix-config.js
const fs = require('fs');
const path = require('path');
const f = path.join(__dirname, 'config.json');
const c = JSON.parse(fs.readFileSync(f, 'utf8'));
const ex = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.example.json'), 'utf8'));
c.mmr = { ...c.mmr, start: ex.mmr.start };
c.ranks = ex.ranks;
c.roles = { ...ex.roles, ...(c.roles || {}) };                        // Rang-Rollen (eigene Einstellungen bleiben)
c.ranked.points = ex.ranked.points;                                   // 15/11/7/2: im 2v2 ist Platz 1+4 knapp schlechter als 2+3
c.ranked.maxTrackRepeat = ex.ranked.maxTrackRepeat;                   // 1 = keine doppelten Strecken in einem Paket
c.ranked.dcBonus = c.ranked.dcBonus ?? ex.ranked.dcBonus;
c.channels.commandOnly = c.channels.commandOnly ?? ex.channels.commandOnly;   // Nur-Befehle-Kanäle (danach per /togglemessageclear)
for (const k of ['noShowPenalty', 'noShowMinutes', 'queueReminderMinutes']) c.ranked[k] = c.ranked[k] ?? ex.ranked[k];
if (!c.ranked.queueTimeoutMinutes || c.ranked.queueTimeoutMinutes === 60) c.ranked.queueTimeoutMinutes = ex.ranked.queueTimeoutMinutes;   // alt 60 -> 35
const k = (t) => `${t.track}:${t.variant}`;
const have = new Set((c.ranked.trackPool || []).map(k));
c.ranked.trackPool = ex.ranked.trackPool.filter((t) => have.has(k(t)) || t.track === 0);   // Autovia wieder rein
fs.writeFileSync(f, JSON.stringify(c, null, 2));
console.log(`Start-MMR ${c.mmr.start}, Ränge: ${c.ranks.map((r) => `${r.name} ab ${r.min}`).join(', ')}`);
console.log(`Nur Befehle in: ${c.channels.commandOnly.join(', ')} (gilt beim ersten Start; danach /togglemessageclear)`);
console.log(`Queue: Erinnerung nach ${c.ranked.queueReminderMinutes} min, raus nach ${c.ranked.queueTimeoutMinutes} min · No-Show −${c.ranked.noShowPenalty} MMR`);
console.log(`Punkte ${c.ranked.points.join('/')}, ${c.ranked.trackPool.length} Strecken im Pool, Rollen: ${c.ranks.map((r) => r.role).join(', ')} + ${c.roles.placement}`);
