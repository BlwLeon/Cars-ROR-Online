// config.json auf den aktuellen Stand bringen: Start-MMR 1000, Ränge (englisch), alle Strecken des Pools.
// Aufruf (Bot vorher stoppen):  node fix-config.js
const fs = require('fs');
const path = require('path');
const f = path.join(__dirname, 'config.json');
const c = JSON.parse(fs.readFileSync(f, 'utf8'));
const ex = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.example.json'), 'utf8'));
c.mmr = { ...c.mmr, start: ex.mmr.start };
c.ranks = ex.ranks;
const k = (t) => `${t.track}:${t.variant}`;
const have = new Set((c.ranked.trackPool || []).map(k));
c.ranked.trackPool = ex.ranked.trackPool.filter((t) => have.has(k(t)) || t.track === 0);   // Autovia wieder rein
fs.writeFileSync(f, JSON.stringify(c, null, 2));
console.log(`Start-MMR ${c.mmr.start}, Ränge: ${c.ranks.map((r) => `${r.name} ab ${r.min}`).join(', ')}`);
console.log(`${c.ranked.trackPool.length} Strecken im Pool`);
