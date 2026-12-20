import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { inspectAmazonProduct } from '../src/application/inspect-amazon-product.js';
import { analyzeAmazonProduct } from '../src/application/analyze-product.js';
import { createFakeIntelligenceProvider } from './helpers/fake-intelligence-provider.js';
import { createIntelligenceInsight } from '../src/domain/intelligence-insight.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const SECOND_CAPTURE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-second-capture.json');

function setup() {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  return { db, repo, tenant, store, channelAccount };
}

test('runs identify -> acquire -> normalize -> persist -> analyze -> report end to end, offline', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  const result = await analyzeAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  assert.equal(result.listing.external_id, 'B0FIXTURE1');
  assert.ok(result.metrics.length > 0);
  assert.ok(result.findings.length > 0);
  assert.deepEqual(result.insights, []); // default null provider
  assert.equal(result.reportModel.sourceMetadata.intelligenceMode, 'DETERMINISTIC_ONLY');

  const reloadedAnalysis = repo.getAnalysis(result.analysis.id);
  assert.equal(JSON.parse(reloadedAnalysis.metrics_json).length, result.metrics.length);

  const reloadedReport = repo.getReport(result.report.id);
  assert.equal(JSON.parse(reloadedReport.report_json).identity.externalId, 'B0FIXTURE1');
  db.close();
});

test('inspectAmazonProduct (PKG-03) is unmodified and independently usable — no backward-compat break', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  const result = await inspectAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  // Exact PKG-03 shape — no analysis/report fields leak in.
  assert.deepEqual(Object.keys(result).sort(), ['evidence', 'identity', 'listing', 'provenance', 'reviews', 'run', 'snapshot'].sort());
  db.close();
});

test('a real IntelligenceProvider only adds insights layered on top — metrics/findings are identical to the null-provider run', async () => {
  const runOnce = async (provider) => {
    const { repo, tenant, channelAccount } = setup();
    const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
    return analyzeAmazonProduct({
      input: 'B0FIXTURE1',
      connector,
      repo,
      tenantId: tenant.id,
      channelAccountId: channelAccount.id,
      intelligenceProvider: provider,
    });
  };

  const deterministicOnly = await runOnce(undefined);
  const withFake = await runOnce(createFakeIntelligenceProvider());

  // Each run persists into its own fresh in-memory db, so evidence/computedAt
  // are necessarily different random ids/timestamps — compare only the
  // semantically meaningful fields (state/value/unit/method).
  const stripVolatile = (metrics) =>
    metrics.map(({ computedAt, evidenceIds, ...rest }) =>
      rest.key === 'source_freshness' ? { ...rest, value: null } : rest
    );
  assert.deepEqual(stripVolatile(deterministicOnly.metrics), stripVolatile(withFake.metrics));
  assert.equal(withFake.insights.length, 1);
  assert.equal(withFake.reportModel.sourceMetadata.intelligenceMode, 'PROVIDER_SYNTHESIS');
  assert.equal(withFake.reportModel.sourceMetadata.intelligenceProvider, 'fake');
});

test('rejects a malformed IntelligenceProvider before doing any work', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  await assert.rejects(
    () =>
      analyzeAmazonProduct({
        input: 'B0FIXTURE1',
        connector,
        repo,
        tenantId: tenant.id,
        channelAccountId: channelAccount.id,
        intelligenceProvider: { name: 'broken' }, // missing analyze()
      }),
    /implement analyze/
  );
});

test('a provider that throws during analyze() degrades to zero insights — metrics/findings are unaffected', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const failingProvider = {
    name: 'flaky',
    async analyze() {
      throw new Error('ECONNRESET');
    },
  };

  const result = await analyzeAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
    intelligenceProvider: failingProvider,
  });

  assert.deepEqual(result.insights, []);
  assert.ok(result.metrics.length > 0);
  assert.ok(result.findings.length > 0);
  assert.equal(result.reportModel.sourceMetadata.intelligenceMode, 'PROVIDER_UNAVAILABLE');
  assert.match(result.reportModel.sourceMetadata.intelligenceError, /ECONNRESET/);
});

test('a provider returning a non-array insights field (malformed, not thrown) degrades exactly like a thrown error', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const malformedProvider = {
    name: 'garbage-in',
    async analyze() {
      return { insights: 'not-an-array' };
    },
  };

  const result = await analyzeAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
    intelligenceProvider: malformedProvider,
  });

  assert.deepEqual(result.insights, []);
  assert.equal(Array.isArray(result.reportModel.intelligenceInsights), true);
  assert.equal(result.reportModel.summary.insightCount, 0);
  assert.equal(result.reportModel.sourceMetadata.intelligenceMode, 'PROVIDER_UNAVAILABLE');
  assert.match(result.reportModel.sourceMetadata.intelligenceError, /non-array insights/);
});

test('first analysis of a listing has no changeSince; re-capturing the same listing reports deterministic deltas vs the previous analysis', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const analyze = (fixturePath) =>
    analyzeAmazonProduct({
      input: 'B0FIXTURE1',
      connector: createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) }),
      repo,
      tenantId: tenant.id,
      channelAccountId: channelAccount.id,
    });

  const first = await analyze(RAW_FIXTURE);
  assert.equal(first.changeSince, null);
  assert.equal(first.reportModel.changeSince, null);

  const second = await analyze(SECOND_CAPTURE_FIXTURE);

  // Same listing identity, a distinct new analysis row.
  assert.equal(second.listing.id, first.listing.id);
  assert.notEqual(second.analysis.id, first.analysis.id);

  const cs = second.reportModel.changeSince;
  assert.ok(cs, 'second capture should carry a changeSince section');
  assert.equal(cs.previousAnalysisId, first.analysis.id);
  assert.equal(cs.previousGeneratedAt, first.analysis.generated_at);
  assert.equal(cs.changeCount, cs.changes.length);

  const byKey = Object.fromEntries(cs.changes.map((c) => [c.key, c]));
  assert.equal(byKey.price_observation.direction, 'down');
  assert.equal(byKey.price_observation.from, 34.9);
  assert.equal(byKey.price_observation.to, 31.9);
  assert.equal(byKey.review_volume.direction, 'up');
  assert.equal(byKey.rating_quality.direction, 'up');
  assert.equal(byKey.rating_quality.note, 'tier good → excellent');
  // list_price held at 39.9 while price fell, so the discount widened.
  assert.equal(byKey.discount_relation.direction, 'up');

  // The diff is layered on top — the current metrics are still the fresh ones.
  const currentPrice = second.metrics.find((m) => m.key === 'price_observation');
  assert.deepEqual(currentPrice.value, { amount: 31.9, currency: 'USD' });

  // changeSince round-trips through the persisted report JSON.
  const persisted = JSON.parse(repo.getReport(second.report.id).report_json);
  assert.equal(persisted.changeSince.changeCount, cs.changeCount);
  assert.equal(persisted.changeSince.previousAnalysisId, first.analysis.id);

  db.close();
});

test('an unchanged re-capture reports a changeSince section with zero changes', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const analyze = () =>
    analyzeAmazonProduct({
      input: 'B0FIXTURE1',
      connector: createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) }),
      repo,
      tenantId: tenant.id,
      channelAccountId: channelAccount.id,
    });

  await analyze();
  const second = await analyze();

  assert.ok(second.reportModel.changeSince);
  assert.equal(second.reportModel.changeSince.changeCount, 0);
  assert.deepEqual(second.reportModel.changeSince.changes, []);
  db.close();
});

test('changeSince always compares against the most recent prior analysis, not an arbitrary earlier one', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const analyze = (fixturePath) =>
    analyzeAmazonProduct({
      input: 'B0FIXTURE1',
      connector: createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) }),
      repo,
      tenantId: tenant.id,
      channelAccountId: channelAccount.id,
    });

  const first = await analyze(RAW_FIXTURE); // price 34.9
  const second = await analyze(SECOND_CAPTURE_FIXTURE); // price 31.9
  const third = await analyze(RAW_FIXTURE); // price back to 34.9

  // Three distinct analyses of one listing.
  assert.equal(new Set([first.analysis.id, second.analysis.id, third.analysis.id]).size, 3);

  // The third run's baseline must be the SECOND analysis (the latest prior),
  // so the reported price move is 31.9 -> 34.9, not 34.9 -> 34.9 vs the first.
  const cs = third.reportModel.changeSince;
  assert.equal(cs.previousAnalysisId, second.analysis.id);
  assert.equal(cs.previousGeneratedAt, second.analysis.generated_at);
  const priceChange = cs.changes.find((c) => c.key === 'price_observation');
  assert.ok(priceChange, 'a price change vs the second analysis is expected');
  assert.equal(priceChange.from, 31.9);
  assert.equal(priceChange.to, 34.9);
  assert.equal(priceChange.direction, 'up');

  db.close();
});

test('sparse data still produces a usable report (no crash, findings/metrics stay honest)', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({
    source: createFixtureAmazonSource(join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json')),
  });

  const result = await analyzeAmazonProduct({
    input: 'B0SPARSE01',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  assert.ok(result.metrics.some((m) => m.state === 'UNAVAILABLE'));
  assert.ok(result.reportModel.summary.metricCount > 0);
});

test('Voice of Customer: real fixture keyword/sentiment/quotes flow end to end into reportModel.customerThemes and a recurring-complaint finding', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  const result = await analyzeAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  assert.equal(result.customerThemes.length, 2);
  const packaging = result.customerThemes.find((t) => t.theme === 'packaging');
  assert.equal(packaging.sentiment, 'negative');
  assert.equal(packaging.quotes.length, 2);
  assert.equal(result.reportModel.customerThemes.length, 2);

  const complaint = result.findings.find((f) => f.finding_type === 'recurring_customer_complaint');
  assert.ok(complaint, 'a real >=2-quote negative theme must produce a recurring_customer_complaint finding');

  const coverage = result.metrics.find((m) => m.key === 'customer_theme_coverage');
  assert.equal(coverage.state, 'AVAILABLE');
  assert.equal(coverage.value.themeCount, 2);
});

test('Voice of Customer: a real provider receives customerThemes in its analyze() context', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const provider = createFakeIntelligenceProvider();

  const result = await analyzeAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
    intelligenceProvider: provider,
  });

  assert.equal(provider.calls.length, 1);
  assert.equal(provider.calls[0].customerThemes.length, 2);
  assert.equal(result.customerThemes.length, 2);
});

test('Voice of Customer: sparse fixture with zero review themes reports MISSING EVIDENCE honestly, no fabricated theme', async () => {
  const { repo, tenant, channelAccount } = setup();
  const SPARSE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json');
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(SPARSE_FIXTURE) });

  const result = await analyzeAmazonProduct({
    input: 'B0SPARSE12',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  assert.deepEqual(result.customerThemes, []);
  const coverage = result.metrics.find((m) => m.key === 'customer_theme_coverage');
  assert.equal(coverage.state, 'UNAVAILABLE');
  assert.equal(result.findings.some((f) => f.finding_type.startsWith('recurring_customer_')), false);
});

test('a provider that hallucinates a citation to a real-context-shaped but nonexistent finding id is sanitized through the real pipeline, not just the pure function', async () => {
  const { repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const hallucinatingProvider = {
    name: 'hallucinator',
    async analyze({ metrics, findings }) {
      return {
        insights: [
          createIntelligenceInsight({
            provider: 'hallucinator',
            summary: 'A claim citing a real metric and an invented finding id.',
            relatedMetricKeys: [metrics[0].key], // real
            relatedFindingIds: ['f-does-not-exist'], // fabricated — not in `findings`
          }),
          createIntelligenceInsight({
            provider: 'hallucinator',
            summary: 'A claim citing ONLY invented references.',
            relatedFindingIds: ['also-fake', 'still-fake'],
          }),
        ],
      };
    },
  };

  const result = await analyzeAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
    intelligenceProvider: hallucinatingProvider,
  });

  // Insight 2 had zero surviving citations -> dropped entirely.
  assert.equal(result.insights.length, 1);
  assert.equal(result.insights[0].summary, 'A claim citing a real metric and an invented finding id.');
  // Insight 1's real citation survives; the fabricated one is stripped.
  assert.deepEqual(result.insights[0].relatedFindingIds, []);
  assert.ok(result.insights[0].relatedMetricKeys.length > 0);
  assert.equal(result.reportModel.sourceMetadata.intelligenceMode, 'PROVIDER_SYNTHESIS');
});
