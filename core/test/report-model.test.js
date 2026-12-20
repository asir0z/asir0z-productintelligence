import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildReportModel } from '../src/domain/report-model.js';
import { createMetric } from '../src/domain/metric.js';
import { createIntelligenceInsight } from '../src/domain/intelligence-insight.js';

function baseArgs(overrides = {}) {
  return {
    identity: { platform: 'amazon', externalId: 'B0FIXTURE1', canonicalUrl: null, marketplace: 'UNKNOWN' },
    listing: { title: 'Demo Mug', brand: 'Demo Samplebrand', status: 'active' },
    analysisResult: { id: 'a1', analyzer: 'deterministic-v1', snapshotId: 's1', metrics: [], warnings: [] },
    ...overrides,
  };
}

test('requires identity, listing, and analysisResult', () => {
  assert.throws(() => buildReportModel({ ...baseArgs(), identity: null }), /requires a ProductIdentity/);
  assert.throws(() => buildReportModel({ ...baseArgs(), listing: null }), /requires a listing/);
  assert.throws(() => buildReportModel({ ...baseArgs(), analysisResult: null }), /requires an AnalysisResult/);
});

test('is HTML-free: only plain data, no markup, in every section', () => {
  const model = buildReportModel(baseArgs());
  const serialized = JSON.stringify(model);
  assert.doesNotMatch(serialized, /<[a-z]+[\s>]/i);
});

test('never bakes an AI provider name into the report unless one actually ran', () => {
  const model = buildReportModel(baseArgs());
  assert.equal(model.sourceMetadata.intelligenceMode, 'DETERMINISTIC_ONLY');
  assert.deepEqual(model.intelligenceInsights, []);
});

test('classifies findings ending in risk/warning/inconsistency as risks, everything else as opportunities', () => {
  const findings = [
    { finding_type: 'rating_review_count_inconsistency', claim: 'x', evidence_ids: ['e1'] },
    { finding_type: 'sparse_data_warning', claim: 'y', evidence_ids: ['e2'] },
    { finding_type: 'notable_discount', claim: 'z', evidence_ids: ['e3'] },
  ];
  const model = buildReportModel({ ...baseArgs(), findings });
  assert.deepEqual(
    model.risks.map((f) => f.finding_type),
    ['rating_review_count_inconsistency', 'sparse_data_warning']
  );
  assert.deepEqual(
    model.opportunities.map((f) => f.finding_type),
    ['notable_discount']
  );
});

test('citedEvidenceIds is the deduplicated union of every metric/finding evidence id', () => {
  const metrics = [
    createMetric({ key: 'price_observation', state: 'AVAILABLE', value: 1, evidenceIds: ['e1', 'e2'] }),
  ];
  const findings = [{ finding_type: 'notable_discount', claim: 'x', evidence_ids: ['e2', 'e3'] }];
  const model = buildReportModel({
    ...baseArgs(),
    analysisResult: { ...baseArgs().analysisResult, metrics },
    findings,
  });
  assert.deepEqual(model.evidence.citedEvidenceIds.sort(), ['e1', 'e2', 'e3']);
});

test('carries intelligence insights without letting them replace metrics/findings', () => {
  const metrics = [createMetric({ key: 'price_observation', state: 'AVAILABLE', value: 1 })];
  const insight = createIntelligenceInsight({ provider: 'fake', summary: 'Prices look competitive.' });
  const model = buildReportModel({
    ...baseArgs(),
    analysisResult: { ...baseArgs().analysisResult, metrics },
    insights: [insight],
    intelligenceMode: 'PROVIDER_SYNTHESIS',
  });
  assert.deepEqual(model.metrics, metrics);
  assert.deepEqual(model.intelligenceInsights, [insight]);
  assert.equal(model.sourceMetadata.intelligenceMode, 'PROVIDER_SYNTHESIS');
});

test('summary reflects metric/finding/insight counts', () => {
  const metrics = [
    createMetric({ key: 'a', state: 'AVAILABLE', value: 1 }),
    createMetric({ key: 'b', state: 'UNAVAILABLE', reason: 'no evidence' }),
  ];
  const model = buildReportModel({ ...baseArgs(), analysisResult: { ...baseArgs().analysisResult, metrics } });
  assert.equal(model.summary.metricCount, 2);
  assert.equal(model.summary.availableMetricCount, 1);
});
