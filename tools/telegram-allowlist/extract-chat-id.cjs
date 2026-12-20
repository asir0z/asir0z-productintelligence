// Runs INSIDE the n8n container: `node - <executionId>... < extract-chat-id.cjs`.
// Reads the Telegram Trigger chat of the given executions of the Telegram
// Product Report workflow from n8n's own database (read-only) and writes the
// chat ID to stdout ONLY, for capture into a shell variable that is never
// echoed. Refuses (exit 1, nothing on stdout) unless every given execution is
// a private chat and they all agree. Never logs the ID anywhere.
const { DatabaseSync } = require('node:sqlite');
const flatted = require('/usr/local/lib/node_modules/n8n/node_modules/flatted');

// PI_N8N_DB / PI_TG_WORKFLOW_ID override the defaults for isolated acceptance only.
const DB_PATH = process.env.PI_N8N_DB || '/home/node/.n8n/database.sqlite';
const WORKFLOW_ID = process.env.PI_TG_WORKFLOW_ID || '8fe4464db6bf59eb';
const ids = process.argv.slice(2);
const fail = (why) => {
  process.stderr.write(`extract-chat-id: ${why}\n`);
  process.exit(1);
};
if (ids.length === 0) fail('pass one or more execution ids');

const db = new DatabaseSync(DB_PATH, { readOnly: true });
const chats = new Set();
for (const id of ids) {
  const row = db
    .prepare('SELECT d.data FROM execution_entity e JOIN execution_data d ON d.executionId = e.id WHERE e.id = ? AND e.workflowId = ?')
    .get(id, WORKFLOW_ID);
  if (!row) fail(`execution ${id} not found for workflow ${WORKFLOW_ID}`);
  const run = flatted.parse(row.data);
  const chat = run?.resultData?.runData?.['Telegram Trigger']?.[0]?.data?.main?.[0]?.[0]?.json?.message?.chat;
  if (!chat || chat.type !== 'private' || !/^[0-9]{5,15}$/.test(String(chat.id))) fail(`execution ${id} has no private chat`);
  chats.add(String(chat.id));
}
db.close();
if (chats.size !== 1) fail('the given executions do not share one chat');
process.stdout.write([...chats][0]);
