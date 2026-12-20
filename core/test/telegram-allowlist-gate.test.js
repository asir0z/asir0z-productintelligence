import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Contract for the owner-only Telegram allowlist (PI-ALLOW-01): only chats
// listed in the n8n Data Table pi_telegram_allowlist may reach any reply node,
// the Product Intelligence sub-workflow, Core or Apify; every other chat ends
// silently at the gate. The IDs live only in the Data Table, never here.
// Runtime behaviour (no table, owner, strangers) is proven by the isolated n8n
// acceptance recorded in the PI-ALLOW-01 checkpoint.
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const tg = JSON.parse(readFileSync(join(ROOT, 'workflows', 'Telegram_Product_Report.json'), 'utf8'));
const node = (name) => tg.nodes.find((n) => n.name === name);
const next = (name) => (tg.connections[name]?.main ?? []).flat().map((c) => c.node);

const GATE = 'Check Chat Allowlist';
const OUTBOUND_TYPES = new Set(['n8n-nodes-base.telegram', 'n8n-nodes-base.executeWorkflow', 'n8n-nodes-base.httpRequest']);

function reachableFrom(start, { without = null } = {}) {
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name) || name === without) continue;
    seen.add(name);
    queue.push(...next(name));
  }
  return seen;
}

test('the gate is an n8n Data Table rowExists lookup of the chat ID, by table name', () => {
  const gate = node(GATE);
  assert.equal(gate.type, 'n8n-nodes-base.dataTable');
  assert.equal(gate.parameters.resource, 'row');
  assert.equal(gate.parameters.operation, 'rowExists');
  assert.deepEqual(gate.parameters.dataTableId, { __rl: true, mode: 'name', value: 'pi_telegram_allowlist' });
  assert.equal(gate.parameters.matchType, 'allConditions');
  assert.deepEqual(gate.parameters.filters.conditions, [
    { keyName: 'chat_id', condition: 'eq', keyValue: "={{ String($json.chat_id ?? '') }}" },
  ]);
});

test('wiring: Telegram Trigger -> Extract Request -> gate -> Route Request, nothing else in between', () => {
  assert.deepEqual(next('Telegram Trigger'), ['Extract Request']);
  assert.deepEqual(next('Extract Request'), [GATE]);
  assert.deepEqual(next(GATE), ['Route Request']);
  const extract = node('Extract Request');
  assert.equal(extract.type, 'n8n-nodes-base.code', 'Extract Request only parses; it sends nothing');
});

test('no reply, sub-workflow or HTTP node is reachable from the trigger without passing the gate', () => {
  const outbound = tg.nodes.filter((n) => OUTBOUND_TYPES.has(n.type)).map((n) => n.name);
  assert.ok(outbound.includes('Send Welcome Message') && outbound.includes('Run Product Intelligence'));
  const withGate = reachableFrom('Telegram Trigger');
  for (const name of outbound) assert.ok(withGate.has(name), `${name} should still be reachable through the gate`);
  const bypass = reachableFrom('Telegram Trigger', { without: GATE });
  assert.deepEqual(outbound.filter((name) => bypass.has(name)), [], 'outbound nodes reachable around the gate');
});

test('fail-closed: a missing table or lookup error stops the execution with no reply path', () => {
  const gate = node(GATE);
  assert.equal(gate.onError, undefined, 'errors must not continue to any output');
  assert.notEqual(gate.alwaysOutputData, true, 'an empty lookup must produce no item');
  assert.notEqual(gate.continueOnFail, true);
  assert.equal(tg.settings?.errorWorkflow, undefined, 'no error workflow that could reply to the sender');
});

test('no chat ID is hardcoded in the workflow', () => {
  for (const n of tg.nodes) {
    const params = JSON.stringify(n.parameters);
    // Telegram chat IDs are 5+ digit integers (groups negative).
    assert.doesNotMatch(params, /(?<![\w.])-?\d{6,15}(?![\w.])/, `${n.name} contains a numeric literal that could be a chat ID`);
  }
});

test('allowlist tools carry no chat IDs and print fingerprints only', () => {
  for (const file of ['extract-chat-id.cjs', 'verify-allowlist.cjs']) {
    const src = readFileSync(join(ROOT, 'tools', 'telegram-allowlist', file), 'utf8');
    assert.doesNotMatch(src, /(?<![\w.])-?\d{6,15}(?![\w.])/, file);
  }
  const verify = readFileSync(join(ROOT, 'tools', 'telegram-allowlist', 'verify-allowlist.cjs'), 'utf8');
  assert.match(verify, /fingerprints/);
  assert.doesNotMatch(verify, /console\.log\([^)]*chat_id/);
  const extract = readFileSync(join(ROOT, 'tools', 'telegram-allowlist', 'extract-chat-id.cjs'), 'utf8');
  assert.doesNotMatch(extract, /console\./, 'the extractor writes the ID to stdout only via process.stdout, never logs');
  assert.match(extract, /readOnly: true/);
});
