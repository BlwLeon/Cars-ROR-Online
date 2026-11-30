// Konsistente Kopie der Datenbank (auch während der Bot läuft), rollierend pro Wochentag.
// Aufruf: node backup.js [zielordner]   (Standard: ~/rorm-backup)
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DatabaseSync } = require('node:sqlite');

const dir = process.argv[2] || path.join(os.homedir(), 'rorm-backup');
fs.mkdirSync(dir, { recursive: true });
const day = new Date().toLocaleDateString('en', { weekday: 'short' });
const out = path.join(dir, `ranked-${day}.db`);
fs.rmSync(out, { force: true });
new DatabaseSync(path.join(__dirname, 'data', 'ranked.db')).exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
console.log('Backup:', out);
