import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { synthesizeDecisions } from '../src/analysis/decision-analyzer.js';
import { localizeDecisionOutput } from '../src/rendering/decision-i18n.js';
import { buildReportSections, renderReportText } from '../src/rendering/report-export.js';
import { initDb } from '../src/persistence/db.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'src', 'cli.js');
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const FUNNEL = join(HERE, 'fixtures', 'funnel');

const env = { ...process.env, APIFY_TOKEN: '', OPENAI_API_KEY: '', PI_DB_PATH: '' };
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
const funnelCount = (dbPath) => {
  const db = initDb(dbPath);
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM evidence WHERE evidence_type = 'storefront_funnel'").get().n;
  } finally {
    db.close();
  }
};

test('CLI import-funnel: dry run, real import, NOOP re-import, coded rejection, JSON purity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-cli-funnel-'));
  const dbPath = join(dir, 'cli.db');
  try {
    assert.equal((await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: () => {} })).ok, true);
    const base = ['import-funnel', join(FUNNEL, 'golden-six-months.csv'), '--source', 'store-golden', '--map', join(FUNNEL, 'mapping.json'), '--db', dbPath];

    const dry = cli([...base, '--dry-run', '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    const dryResult = JSON.parse(dry.stdout);
    assert.equal(dryResult.telemetry.dryRun, true);
    assert.equal(dryResult.telemetry.recordsPlanned, 6);
    assert.equal(dryResult.telemetry.providerCalls, 0);
    assert.equal(funnelCount(dbPath), 0);

    const real = cli(base);
    assert.equal(real.status, 0, real.stderr);
    assert.ok(real.stdout.includes('Batch status:        IMPORTED'));
    assert.ok(!real.stdout.includes('STORE-PRODUCT-77') && !real.stdout.includes('1040'), 'no record values');
    assert.ok(!real.stdout.includes(FUNNEL), 'no absolute source path');
    assert.equal(funnelCount(dbPath), 6);

    const again = JSON.parse(cli([...base, '--json']).stdout);
    assert.equal(again.telemetry.batchStatus, 'NOOP');
    assert.equal(again.telemetry.recordsSkippedIdempotent, 6);

    const bad = cli(['import-funnel', join(FUNNEL, 'formula.csv'), '--source', 'store-golden', '--map', join(FUNNEL, 'mapping.json'), '--db', dbPath, '--json']);
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).error, 'INVALID_SOURCE_DATA');
    assert.ok(!bad.stdout.includes('    at ') && !bad.stderr.includes('    at '));
    assert.equal(funnelCount(dbPath), 6);

    assert.equal(cli(['import-funnel', join(FUNNEL, 'golden-six-months.csv'), '--db', dbPath]).status, 2, 'usage error');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('storefront source domain renders in English and Turkish without raw keys or undefined', () => {
  const praise = { finding_type: 'recurring_customer_praise', claim: 'Recurring customer praise theme "handmade look": nice.', evidence_ids: ['ef1'] };
  const rate = { key: 'session_to_purchase_rate', state: 'AVAILABLE', value: { rate: 0.08, numerator: 8, denominator: 100 }, evidenceIds: ['sf1'] };
  const decision = synthesizeDecisions({ subject: { id: 's1', findings: [praise], metrics: [rate] }, comparison: null, ratingTrajectory: null });
  const [item] = decision.items;
  assert.ok(item.sourceDomains.includes('storefront'));
  assert.deepEqual(item.verificationMetricKeys, ['customer_theme_coverage', 'session_to_purchase_rate']);
  const reportModel = {
    identity: { platform: 'amazon', externalId: 'B0TEST', marketplace: 'US' },
    summary: { title: 'Test product' }, metrics: [], findings: [], customerThemes: [],
    sourceMetadata: { intelligenceMode: 'DETERMINISTIC_ONLY', warnings: [] },
  };
  for (const [locale, label] of [['en', 'Storefront'], ['tr', 'Mağaza']]) {
    const localized = localizeDecisionOutput(decision, { reportModel }, locale);
    const text = renderReportText(buildReportSections({ reportModel, decision: { decision: localized, comparison: null, evidence: {} } }, { locale }));
    assert.ok(text.toUpperCase().includes(label.toUpperCase()) || text.includes(label), `${locale} domain label`);
    assert.ok(!text.includes('decision.domain.'), `${locale} raw key`);
    assert.ok(!text.includes('undefined'), `${locale} undefined`);
  }
});
