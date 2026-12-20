import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { inspectAmazonProduct } from '../src/application/inspect-amazon-product.js';
import { analyzeListingSnapshot, parseCategoryRank } from '../src/analysis/deterministic-analyzer.js';
import { compareAnalyses } from '../src/analysis/history-analyzer.js';
import { diffAnalyses } from '../src/analysis/analysis-diff.js';
import { buildMetricHistory } from '../src/analysis/metric-history.js';
import { compareListings } from '../src/analysis/comparison-analyzer.js';
import { localizeComparisonResult } from '../src/rendering/comparison-i18n.js';
import { t } from '../src/rendering/report-i18n.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const CHANGED_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-changed.json');
const SECOND_CAPTURE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-second-capture.json');
const COMPETITOR_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-competitor.json');
const SPARSE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json');

async function acquire(fixturePath, asin) {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) });
  const result = await inspectAmazonProduct({
    input: asin,
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });
  db.close();
  return result;
}

function makeEvidenceRow({ id = 'e1', evidenceType, rawValue, normalizedValue }) {
  return {
    id,
    evidence_type: evidenceType,
    raw_value: JSON.stringify(rawValue),
    normalized_value: JSON.stringify(normalizedValue),
    source_type: 'third_party_provider',
    source_method: 'apify',
    confidence: null,
    sensitivity: 'PUBLIC',
  };
}

test('deterministic analyzer: missing category_rank evidence yields UNAVAILABLE', () => {
  const { metrics } = analyzeListingSnapshot({ evidence: [] });
  const bsr = metrics.find((m) => m.key === 'category_rank');
  assert.ok(bsr);
  assert.equal(bsr.state, 'UNAVAILABLE');
  assert.match(bsr.reason, /no category_rank evidence captured/);
  assert.equal(bsr.value, null);
  assert.deepEqual(bsr.evidenceIds, []);
});

test('deterministic analyzer: empty or invalid category rank yields UNAVAILABLE with reason and cites evidence', () => {
  const emptyRow = makeEvidenceRow({
    id: 'e-empty',
    evidenceType: 'category_rank',
    rawValue: [],
    normalizedValue: [],
  });
  const { metrics: m1 } = analyzeListingSnapshot({ evidence: [emptyRow] });
  const bsr1 = m1.find((m) => m.key === 'category_rank');
  assert.equal(bsr1.state, 'UNAVAILABLE');
  assert.match(bsr1.reason, /no valid category and positive integer rank/);
  assert.deepEqual(bsr1.evidenceIds, ['e-empty']);

  const invalidRow = makeEvidenceRow({
    id: 'e-invalid',
    evidenceType: 'category_rank',
    rawValue: [{ category: '', rank: 0 }, { category: 'Books', rank: -5 }],
    normalizedValue: [{ category: '', rank: 0 }, { category: 'Books', rank: -5 }],
  });
  const { metrics: m2 } = analyzeListingSnapshot({ evidence: [invalidRow] });
  const bsr2 = m2.find((m) => m.key === 'category_rank');
  assert.equal(bsr2.state, 'UNAVAILABLE');
  assert.match(bsr2.reason, /no valid category and positive integer rank/);
  assert.deepEqual(bsr2.evidenceIds, ['e-invalid']);
});

test('deterministic analyzer: single valid category rank yields AVAILABLE with category, rank, and method', () => {
  const row = makeEvidenceRow({
    id: 'e-bsr-1',
    evidenceType: 'category_rank',
    rawValue: [{ category: 'Mugs', rank: 128 }],
    normalizedValue: [{ category: 'Mugs', rank: 128 }],
  });
  const { metrics } = analyzeListingSnapshot({ evidence: [row] });
  const bsr = metrics.find((m) => m.key === 'category_rank');
  assert.ok(bsr);
  assert.equal(bsr.state, 'AVAILABLE');
  assert.equal(bsr.value.category, 'Mugs');
  assert.equal(bsr.value.rank, 128);
  assert.deepEqual(bsr.value.ranks, [{ category: 'Mugs', rank: 128 }]);
  assert.equal(bsr.unit, 'Mugs');
  assert.deepEqual(bsr.evidenceIds, ['e-bsr-1']);
  assert.match(bsr.method, /category-rank-v1/);
  assert.match(bsr.method, /no sales volume or demand estimation/);
});

test('deterministic analyzer: multiple category ranks preserves all in ranks array and selects primary', () => {
  const row = makeEvidenceRow({
    id: 'e-bsr-multi',
    evidenceType: 'category_rank',
    rawValue: [
      { category: 'Novelty Coffee Mugs', rank: '#12' },
      { category: 'Kitchen & Dining', rank: '1,420' },
    ],
    normalizedValue: [
      { category: 'Novelty Coffee Mugs', rank: 12 },
      { category: 'Kitchen & Dining', rank: 1420 },
    ],
  });
  const { metrics } = analyzeListingSnapshot({ evidence: [row] });
  const bsr = metrics.find((m) => m.key === 'category_rank');
  assert.equal(bsr.state, 'AVAILABLE');
  assert.equal(bsr.value.category, 'Novelty Coffee Mugs');
  assert.equal(bsr.value.rank, 12);
  assert.equal(bsr.value.ranks.length, 2);
  assert.deepEqual(bsr.value.ranks[1], { category: 'Kitchen & Dining', rank: 1420 });
});

test('real fixtures: raw fixture has BSR 128 in Mugs; sparse fixture is UNAVAILABLE', async () => {
  const rawAcquisition = await acquire(RAW_FIXTURE, 'B0FIXTURE1');
  const { metrics: rawMetrics } = analyzeListingSnapshot({
    evidence: rawAcquisition.evidence,
    sourceObservedAt: rawAcquisition.provenance.sourceObservedAt,
  });
  const rawBsr = rawMetrics.find((m) => m.key === 'category_rank');
  assert.equal(rawBsr.state, 'AVAILABLE');
  assert.equal(rawBsr.value.category, 'Mugs');
  assert.equal(rawBsr.value.rank, 128);

  const sparseAcquisition = await acquire(SPARSE_FIXTURE, 'B0SPARSE01');
  const { metrics: sparseMetrics } = analyzeListingSnapshot({
    evidence: sparseAcquisition.evidence,
    sourceObservedAt: sparseAcquisition.provenance.sourceObservedAt,
  });
  const sparseBsr = sparseMetrics.find((m) => m.key === 'category_rank');
  assert.equal(sparseBsr.state, 'UNAVAILABLE');
});

test('history analyzer: rank improvement (141 -> 94) is favorable; rank regression (128 -> 141) is unfavorable', () => {
  const makeAnalysis = (rank, category = 'Mugs', generatedAt = '2026-08-01T00:00:00Z') => ({
    analysisId: `a-${rank}`,
    generatedAt,
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category, rank, ranks: [{ category, rank }] },
        unit: category,
        evidenceIds: ['e1'],
      },
    ],
  });

  // Worsened: rank number rose from 128 to 141 (+13) -> unfavorable (regression)
  const regressionComp = compareAnalyses({
    previous: makeAnalysis(128, 'Mugs', '2026-08-01T00:00:00Z'),
    current: makeAnalysis(141, 'Mugs', '2026-08-02T00:00:00Z'),
  });
  const regChange = regressionComp.changes.find((c) => c.key === 'category_rank');
  assert.ok(regChange);
  assert.equal(regChange.delta, 13);
  assert.equal(regChange.direction, 'up');
  assert.equal(regChange.favorable, false);
  assert.equal(regChange.material, true);
  assert.equal(regressionComp.findings[0].changeType, 'regression');

  // Improved: rank number fell from 141 to 94 (-47) -> favorable (movement)
  const improvementComp = compareAnalyses({
    previous: makeAnalysis(141, 'Mugs', '2026-08-02T00:00:00Z'),
    current: makeAnalysis(94, 'Mugs', '2026-08-03T00:00:00Z'),
  });
  const impChange = improvementComp.changes.find((c) => c.key === 'category_rank');
  assert.ok(impChange);
  assert.equal(impChange.delta, -47);
  assert.equal(impChange.direction, 'down');
  assert.equal(impChange.favorable, true);
  assert.equal(impChange.material, true);
  assert.equal(improvementComp.findings[0].changeType, 'movement');

  // Flat: same rank (128 -> 128)
  const flatComp = compareAnalyses({
    previous: makeAnalysis(128, 'Mugs', '2026-08-01T00:00:00Z'),
    current: makeAnalysis(128, 'Mugs', '2026-08-02T00:00:00Z'),
  });
  const flatChange = flatComp.changes.find((c) => c.key === 'category_rank');
  assert.equal(flatChange.delta, 0);
  assert.equal(flatChange.direction, 'flat');
  assert.equal(flatChange.favorable, null);
  assert.equal(flatChange.material, false);
});

test('history analyzer: category changed yields incomparable transition, never a fabricated delta', () => {
  const previous = {
    analysisId: 'a1',
    generatedAt: '2026-08-01T00:00:00Z',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 128 },
        unit: 'Mugs',
      },
    ],
  };
  const current = {
    analysisId: 'a2',
    generatedAt: '2026-08-02T00:00:00Z',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Kitchenware', rank: 50 },
        unit: 'Kitchenware',
      },
    ],
  };

  const comp = compareAnalyses({ previous, current });
  const change = comp.changes.find((c) => c.key === 'category_rank');
  assert.ok(change);
  assert.equal(change.transition, 'incomparable');
  assert.match(change.reason, /category changed \("Mugs" -> "Kitchenware"\)/);
  assert.equal(change.material, true);
  assert.equal(change.delta, null);

  // analysis-diff must also guard category mismatch
  const diff = diffAnalyses({ previous, current });
  const diffChange = diff.find((c) => c.key === 'category_rank');
  assert.ok(diffChange);
  assert.equal(diffChange.changeType, 'incomparable');
  assert.match(diffChange.note, /category changed/);
});

test('metric history: builds time series across captures in same category', () => {
  const entries = [
    {
      analysisId: 'a1',
      generatedAt: '2026-08-01T00:00:00Z',
      metrics: [{ key: 'category_rank', state: 'AVAILABLE', value: { category: 'Mugs', rank: 128 } }],
    },
    {
      analysisId: 'a2',
      generatedAt: '2026-08-02T00:00:00Z',
      metrics: [{ key: 'category_rank', state: 'AVAILABLE', value: { category: 'Mugs', rank: 141 } }],
    },
    {
      analysisId: 'a3',
      generatedAt: '2026-08-03T00:00:00Z',
      metrics: [{ key: 'category_rank', state: 'AVAILABLE', value: { category: 'Mugs', rank: 94 } }],
    },
  ];

  const history = buildMetricHistory({ analyses: entries });
  const bsrSeries = history.metrics.find((m) => m.key === 'category_rank');
  assert.ok(bsrSeries);
  assert.equal(bsrSeries.points.length, 3);
  assert.equal(bsrSeries.observations, 3);
  assert.equal(bsrSeries.first, 128);
  assert.equal(bsrSeries.last, 94);
  assert.equal(bsrSeries.min, 94);
  assert.equal(bsrSeries.max, 141);
  assert.equal(bsrSeries.unit, 'Mugs');
  assert.equal(bsrSeries.netChange.abs, -34);
});

test('comparison analyzer: two subjects in same category are COMPARABLE; lower rank leads', () => {
  const subjectA = {
    id: 'sub-a',
    label: 'Handmade Mug',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 128 },
        unit: 'Mugs',
        evidenceIds: ['ea1'],
      },
    ],
  };
  const subjectB = {
    id: 'sub-b',
    label: 'MegaWare Mug',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 14 },
        unit: 'Mugs',
        evidenceIds: ['eb1'],
      },
    ],
  };

  const { dimensions } = compareListings({ subjects: [subjectA, subjectB] });
  const bsrDim = dimensions.find((d) => d.key === 'category_rank');
  assert.ok(bsrDim);
  assert.equal(bsrDim.state, 'AVAILABLE');
  assert.equal(bsrDim.comparability, 'COMPARABLE');
  assert.equal(bsrDim.leaderSubjectId, 'sub-b'); // rank 14 leads rank 128
  assert.equal(bsrDim.gap, 114);
  assert.deepEqual(bsrDim.evidenceIds.sort(), ['ea1', 'eb1']);
  assert.match(bsrDim.observation, /Handmade Mug=128 Mugs; MegaWare Mug=14 Mugs/);
  assert.match(bsrDim.implication, /lower Best Sellers Rank indicates better relative standing/);
});

test('comparison analyzer: subjects in different categories are MISMATCHED_UNITS', () => {
  const subjectA = {
    id: 'sub-a',
    label: 'Handmade Mug',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 128 },
        unit: 'Mugs',
        evidenceIds: ['ea1'],
      },
    ],
  };
  const subjectB = {
    id: 'sub-b',
    label: 'Kitchen Blender',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Small Appliances', rank: 45 },
        unit: 'Small Appliances',
        evidenceIds: ['eb1'],
      },
    ],
  };

  const { dimensions } = compareListings({ subjects: [subjectA, subjectB] });
  const bsrDim = dimensions.find((d) => d.key === 'category_rank');
  assert.equal(bsrDim.comparability, 'MISMATCHED_UNITS');
  assert.equal(bsrDim.leaderSubjectId, null);
  assert.equal(bsrDim.gap, null);
  assert.match(bsrDim.observation, /mismatched units/);
});

test('comparison analyzer: partial evidence when one subject lacks category_rank', () => {
  const subjectA = {
    id: 'sub-a',
    label: 'Handmade Mug',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 128 },
        unit: 'Mugs',
        evidenceIds: ['ea1'],
      },
    ],
  };
  const subjectB = {
    id: 'sub-b',
    label: 'Sparse Product',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'UNAVAILABLE',
        reason: 'no category_rank evidence captured',
      },
    ],
  };

  const { dimensions } = compareListings({ subjects: [subjectA, subjectB] });
  const bsrDim = dimensions.find((d) => d.key === 'category_rank');
  assert.equal(bsrDim.state, 'PARTIAL');
  assert.equal(bsrDim.comparability, 'INSUFFICIENT');
  assert.equal(bsrDim.leaderSubjectId, null);
  assert.match(bsrDim.observation, /only one subject has this evidence/);
});

test('i18n: comparison dimension and implication translate cleanly in English and Turkish', () => {
  const subjectA = {
    id: 'sub-a',
    label: 'Handmade Mug',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 128 },
        unit: 'Mugs',
        evidenceIds: ['ea1'],
      },
    ],
  };
  const subjectB = {
    id: 'sub-b',
    label: 'MegaWare Mug',
    metrics: [
      {
        key: 'category_rank',
        label: 'Best Sellers Rank',
        state: 'AVAILABLE',
        value: { category: 'Mugs', rank: 14 },
        unit: 'Mugs',
        evidenceIds: ['eb1'],
      },
    ],
  };

  const comp = compareListings({ subjects: [subjectA, subjectB] });
  const enComp = localizeComparisonResult(comp, 'en');
  const enDim = enComp.dimensions.find((d) => d.key === 'category_rank');
  assert.equal(enDim.label, 'Best Sellers Rank');
  assert.match(enDim.implication, /lower Best Sellers Rank indicates better relative standing/);

  const trComp = localizeComparisonResult(comp, 'tr');
  const trDim = trComp.dimensions.find((d) => d.key === 'category_rank');
  assert.equal(trDim.label, 'Kategori sıralaması (BSR)');
  assert.match(trDim.implication, /Daha düşük bir kategori sıralaması \(BSR\)/);
  assert.match(trDim.observation, /Kategori sıralaması \(BSR\):/);

  // mlabel translations
  assert.equal(t('en', 'mlabel.category_rank'), 'Best Sellers Rank');
  assert.equal(t('tr', 'mlabel.category_rank'), 'Kategori sıralaması (BSR)');
});

// --- category rank parsing policy (see parseCategoryRank) -----------------

test('parseCategoryRank: accepts positive integers, "#" prefix and consistent thousands grouping', () => {
  const accepted = [
    [128, 128],
    [1, 1],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ['128', 128],
    ['#12', 12],
    [' #128 ', 128],
    ['1234', 1234],
    ['#1,234', 1234],
    ['1,420', 1420],
    ['1.234', 1234],
    ['#12.345', 12345],
    ['12,345,678', 12345678],
    ['1.234.567', 1234567],
  ];
  for (const [input, expected] of accepted) assert.equal(parseCategoryRank(input), expected, JSON.stringify(input));
});

test('parseCategoryRank: rejects decimals, signs, zero, malformed or mixed grouping, overflow and non-numbers', () => {
  const rejected = [
    '12.5', '1,234.5', '1.234,5', '0.5', '12.50',
    '-5', '+5', '#-5', -5, 0, '0', '#0', '000',
    '007', '0128', '1,23', '12,34', '1,2345', ',123', '123,', '1,,234', '1,234.567', '1.234,567',
    '1 234', '1\u00a0234', '##12', '#', '', '  ', 'abc', '12abc', '#12 in Mugs', '1e3', '0x10', 'Infinity',
    12.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, 1e21, '9007199254740993', '99999999999999999999',
    '9,007,199,254,740,993', null, undefined, true, {}, [], [12],
  ];
  for (const input of rejected) assert.equal(parseCategoryRank(input), null, String(typeof input === 'string' ? JSON.stringify(input) : input));
});

test('deterministic analyzer: rank strings that only look numeric never manufacture a rank', () => {
  const analyze = (entries) => {
    const row = makeEvidenceRow({ id: 'e-parse', evidenceType: 'category_rank', rawValue: entries, normalizedValue: entries });
    return analyzeListingSnapshot({ evidence: [row] }).metrics.find((m) => m.key === 'category_rank');
  };
  // Previously "12.5" -> 125 and "-5" -> 5 by stripping non-digits.
  for (const rank of ['12.5', '-5', '1,23', '0', '99999999999999999999']) {
    const bsr = analyze([{ category: 'Mugs', rank }]);
    assert.equal(bsr.state, 'UNAVAILABLE', rank);
    assert.equal(bsr.value, null);
    assert.equal(bsr.reason, 'category_rank evidence contains no valid category and positive integer rank');
    assert.deepEqual(bsr.evidenceIds, ['e-parse']);
  }
  // An invalid entry is dropped, not coerced; valid grouped ranks survive in order.
  const mixed = analyze([{ category: 'Mugs', rank: '12.5' }, { category: 'Kitchen & Dining', rank: '#1,234' }, { category: 'Teapots', rank: '1.234' }]);
  assert.equal(mixed.state, 'AVAILABLE');
  assert.deepEqual(mixed.value.ranks, [{ category: 'Kitchen & Dining', rank: 1234 }, { category: 'Teapots', rank: 1234 }]);
  assert.equal(mixed.value.category, 'Kitchen & Dining');
  assert.equal(mixed.value.rank, 1234);
});
