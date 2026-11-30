// Neue Saison / Testdaten löschen: alle MMR auf den Startwert, Events, Rennen und Statistik weg.
// Launcher-Verknüpfungen (/link) bleiben erhalten. Vorher wird automatisch ein Backup gemacht.
// Aufruf (Bot vorher stoppen):  node reset-mmr.js --yes
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

if (!process.argv.includes('--yes')) {
  console.log('Setzt alle MMR auf den Startwert und löscht Events, Rennen und Statistik (Verknüpfungen bleiben).');
  console.log('Bot vorher stoppen, dann:  node reset-mmr.js --yes');
  process.exit(1);
}
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const start = cfg.mmr?.start ?? 1000;
const file = path.join(__dirname, 'data', 'ranked.db');
const db = new DatabaseSync(file);
const active = db.prepare("SELECT COUNT(*) AS n FROM events WHERE status NOT IN ('done','cancelled')").get().n;
const open = db.prepare("SELECT COUNT(*) AS n FROM events WHERE channel_id IS NOT NULL").get().n;
if ((active || open) && !process.argv.includes('--force')) {
  console.error(`Abbruch: ${active} laufende Lobby(s), ${open} Lobby-Kanal/Kanäle noch nicht gelöscht – erst /forceclose bzw. /closechannel.`);
  console.error('Notfalls: node reset-mmr.js --yes --force  (übrig gebliebene lobby-Kanäle dann in Discord von Hand löschen)');
  process.exit(1);
}
const backup = path.join(__dirname, 'data', `ranked-before-reset-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
db.exec('BEGIN');
db.prepare('UPDATE players SET mmr=?, peak=?, events=0, wins=0').run(start, start);
for (const t of ['mmr_history', 'results', 'races', 'events', 'queue']) db.exec(`DELETE FROM ${t}`);
db.exec("DELETE FROM sqlite_sequence WHERE name='events'");     // Lobby-/Event-Nummern wieder ab 1
db.exec('COMMIT');
console.log(`Fertig: alle Spieler auf ${start} MMR. Backup: ${backup}`);
console.log('Bot wieder starten – die Rangliste im Discord aktualisiert sich nach dem nächsten Event.');
