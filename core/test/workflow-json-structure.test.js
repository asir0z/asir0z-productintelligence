import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Static structural validation of the repository-committed n8n workflow
// JSON files — no live n8n required. This is not a semantic guarantee that
// a workflow runs correctly in n8n, only that it's well-formed enough to be
// importable: valid JSON, every connection references a node that actually
// exists, no duplicate node names/ids. Existing/committed workflow files
// must not regress; the Production Integration phase's edit to
// Product_Intelligence.json is checked more specifically below.
const HERE = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = join(HERE, '..', '..', 'workflows');

function loadWorkflow(name) {
  return JSON.parse(readFileSync(join(WORKFLOWS_DIR, name), 'utf8'));
}

function workflowFiles() {
  return readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.json'));
}

test('every workflow file in workflows/ is valid, structurally sound JSON', () => {
  const files = workflowFiles();
  assert.ok(files.length >= 3, 'expected at least the 3 known workflow files');

  for (const file of files) {
    const wf = loadWorkflow(file);
    assert.ok(wf.id, `${file}: missing id`);
    assert.ok(wf.name, `${file}: missing name`);
    assert.ok(Array.isArray(wf.nodes), `${file}: nodes must be an array`);
    assert.ok(typeof wf.connections === 'object', `${file}: connections must be an object`);

    const nodeNames = new Set();
    const nodeIds = new Set();
    for (const node of wf.nodes) {
      assert.ok(node.name, `${file}: a node is missing a name`);
      assert.ok(node.id, `${file}: node "${node.name}" is missing an id`);
      assert.ok(node.type, `${file}: node "${node.name}" is missing a type`);
      assert.ok(!nodeNames.has(node.name), `${file}: duplicate node name "${node.name}"`);
      assert.ok(!nodeIds.has(node.id), `${file}: duplicate node id "${node.id}" on "${node.name}"`);
      nodeNames.add(node.name);
      nodeIds.add(node.id);
    }

    for (const [sourceName, byConnectionType] of Object.entries(wf.connections)) {
      assert.ok(nodeNames.has(sourceName), `${file}: connection source "${sourceName}" is not a real node`);
      for (const groups of Object.values(byConnectionType)) {
        for (const group of groups) {
          for (const target of group) {
            assert.ok(
              nodeNames.has(target.node),
              `${file}: connection target "${target.node}" (from "${sourceName}") is not a real node`
            );
          }
        }
      }
    }
  }
});

test('Product_Intelligence.json: acquisition/normalization nodes were migrated to the core execution boundary', () => {
  const wf = loadWorkflow('Product_Intelligence.json');
  const nodeNames = new Set(wf.nodes.map((n) => n.name));

  // The legacy Apify actor-call nodes are gone from the repo definition —
  // MIGRATE TO CORE per the migration map, replaced by one HTTP node.
  assert.ok(!nodeNames.has('Run Amazon Actor'), 'Run Amazon Actor should have been replaced');
  assert.ok(!nodeNames.has('Get dataset items'), 'Get dataset items should have been replaced');
  assert.ok(nodeNames.has('PI Core: Acquire & Analyze'), 'expected the new PI Core boundary node');

  const boundaryNode = wf.nodes.find((n) => n.name === 'PI Core: Acquire & Analyze');
  assert.equal(boundaryNode.type, 'n8n-nodes-base.httpRequest');
  assert.match(boundaryNode.parameters.url, /\/v1\/amazon\/report$/);
  assert.equal(boundaryNode.parameters.method, 'POST');

  // Report rendering converged on the core too: the hand-duplicated
  // "Build HTML Report" Code node and the n8n-side LangChain agents are gone;
  // the chain is pure transport around two pi-core calls plus Gotenberg.
  for (const legacy of ['Prepare AI Input', 'Review Intelligence Engine', 'Strategy Consultant', 'Structured Output Parser', 'Build HTML Report']) {
    assert.ok(!nodeNames.has(legacy), `${legacy} should have been replaced by the core boundary`);
  }
  assert.deepEqual(wf.nodes.filter((n) => /langchain/i.test(n.type)).map((n) => n.name), []);
  assert.doesNotMatch(JSON.stringify(wf.nodes.map((n) => n.parameters)), /api\.openai|apify\.com/i);
  const next = (name) => wf.connections[name].main.map((group) => group.map((c) => c.node));
  assert.deepEqual(next('Config'), [['PI Core: Acquire & Analyze']]);
  // A Core business error (422/400/429/502 JSON body) is routed by the gate,
  // not thrown: success continues to rendering, failure to a transport-only
  // error item the Telegram wrapper turns into a reply.
  assert.deepEqual(next('PI Core: Acquire & Analyze'), [['PI Core: Report Ready?']]);
  assert.deepEqual(next('PI Core: Report Ready?'), [['PI Core: Render Report'], ['PI Core: Report Failed']]);
  assert.deepEqual(next('PI Core: Render Report'), [['Create HTML File']]);
  assert.deepEqual(next('Create HTML File'), [['Generate PDF']]);
  assert.deepEqual(next('Generate PDF'), [['Finalize PDF']]);
  const renderNode = wf.nodes.find((n) => n.name === 'PI Core: Render Report');
  assert.equal(renderNode.type, 'n8n-nodes-base.httpRequest');
  assert.match(renderNode.parameters.url, /\/v1\/amazon\/export$/);

  // No Code node may still reference a removed node by name.
  for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    assert.doesNotMatch(n.parameters.jsCode, /\$\(["'](Build HTML Report|Prepare AI Input)["']\)/, `${n.name} references a removed node`);
  }

  // Repo copy is never marked active by this migration — applying it live
  // is a separate, operator-gated step (see the rollback/deployment doc).
  assert.equal(wf.active, false);
});

test('Telegram_Product_Report.json and Web_Product_Report.json are untouched transport wrappers (no business logic added)', () => {
  for (const file of ['Telegram_Product_Report.json', 'Web_Product_Report.json']) {
    const wf = loadWorkflow(file);
    const nodeNames = wf.nodes.map((n) => n.name);
    assert.ok(nodeNames.includes('Run Product Intelligence'), `${file}: expected the sub-workflow call node`);
    // No node in either wrapper talks to Apify/OpenAI/pi-core directly —
    // they only ever call the Product Intelligence sub-workflow.
    const suspiciousTypes = wf.nodes.filter(
      (n) => /apify|langchain/i.test(n.type) || /pi-core|apify\.com|api\.openai/i.test(JSON.stringify(n.parameters ?? {}))
    );
    assert.deepEqual(suspiciousTypes, [], `${file}: found marketplace/AI logic in a wrapper workflow`);
  }

  // The Telegram caption reads only pi-core's deliverySummary (passed through
  // by Finalize PDF) — no score, no re-derived asin/top_actions/tier logic.
  const send = loadWorkflow('Telegram_Product_Report.json').nodes.find((n) => n.name === 'Send PDF Report');
  const caption = send.parameters.additionalFields.caption;
  assert.match(caption, /\$json\.delivery_summary/);
  assert.doesNotMatch(caption, /\$json\.(score|asin|top_actions|product_name)\b|Skor|RECOMMENDED|intelligenceInsights/);
});
