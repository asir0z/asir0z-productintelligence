// Runs INSIDE the n8n container: `node - [expectedFingerprint] < verify-allowlist.cjs`.
// Prints the pi_telegram_allowlist rows as sha256 fingerprints only (never the
// IDs). With an expected fingerprint, exits 1 unless exactly that one row exists.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');

const fp = (v) => 'sha256:' + crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 10);
const db = new DatabaseSync(process.env.PI_N8N_DB || '/home/node/.n8n/database.sqlite', { readOnly: true });
const tables = db.prepare("SELECT id, projectId FROM data_table WHERE name = 'pi_telegram_allowlist'").all();
if (tables.length !== 1) {
  console.log(JSON.stringify({ table: 'missing', count: tables.length }));
  process.exit(1);
}
const rows = db.prepare(`SELECT chat_id FROM "data_table_user_${tables[0].id}"`).all();
const fingerprints = rows.map((r) => fp(r.chat_id));
console.log(JSON.stringify({ table: 'present', rows: rows.length, fingerprints }));
const expected = process.argv[2];
if (expected && !(fingerprints.length === 1 && fingerprints[0] === expected)) process.exit(1);
