import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

import { renderReportModelToHtml } from '../src/rendering/html-report-renderer.js';
import { buildReportModel } from '../src/domain/report-model.js';
import { createMetric } from '../src/domain/metric.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = join(HERE, '..', '..', 'templates', 'report-template.html');
const TEMPLATE = readFileSync(TEMPLATE_PATH, 'utf8');

function fullReportModel() {
  const metrics = [
    createMetric({ key: 'price_observation', state: 'AVAILABLE', value: { amount: 34.9, currency: 'USD' } }),
    createMetric({ key: 'rating_quality', state: 'AVAILABLE', value: { rating: 4.4, tier: 'good' } }),
    createMetric({ key: 'review_volume', state: 'AVAILABLE', value: { count: 246, tier: 'high' } }),
  ];
  const findings = [
    { finding_type: 'notable_discount', claim: 'Priced 12.53% below list.', evidence_ids: ['e1'] },
    { finding_type: 'rating_review_count_inconsistency', claim: 'Rating present without review count.', evidence_ids: ['e2'] },
  ];
  return buildReportModel({
    identity: { platform: 'amazon', externalId: 'B0FIXTURE1', canonicalUrl: null, marketplace: 'UNKNOWN' },
    listing: { title: 'Demo Handmade Ceramic Mug', brand: 'Demo Samplebrand', status: 'active' },
    analysisResult: { id: 'a1', analyzer: 'deterministic-v1', snapshotId: 's1', metrics, warnings: [] },
    findings,
  });
}

test('requires a ReportModel and a template string', () => {
  assert.throws(() => renderReportModelToHtml(null, TEMPLATE), /requires a ReportModel/);
  assert.throws(() => renderReportModelToHtml(fullReportModel(), ''), /requires a template string/);
});

test('renders against the real shipped template with zero unresolved placeholders', () => {
  const { html, unresolvedPlaceholders } = renderReportModelToHtml(fullReportModel(), TEMPLATE);
  assert.deepEqual(unresolvedPlaceholders, []);
  assert.match(html, /<!DOCTYPE html>/);
});

test('fills product identity/price/rating/review_count from deterministic Metrics', () => {
  const { html } = renderReportModelToHtml(fullReportModel(), TEMPLATE);
  assert.match(html, /Demo Handmade Ceramic Mug/);
  assert.match(html, /Demo Samplebrand/);
  assert.match(html, /B0FIXTURE1/);
  assert.match(html, /34\.9 USD/);
  assert.match(html, /4\.4 \(good\)/);
  assert.match(html, />246</);
});

test('never fabricates the AI-only 0-100 score — always renders "-"', () => {
  const { html } = renderReportModelToHtml(fullReportModel(), TEMPLATE);
  assert.match(html, /<p class="score-card__value">-<\/p>/);
});

test('risks/opportunities findings populate weaknesses/risks and strengths/actions respectively', () => {
  const { html } = renderReportModelToHtml(fullReportModel(), TEMPLATE);
  assert.match(html, /Rating present without review count\./); // risk
  assert.match(html, /Priced 12\.53% below list\./); // opportunity
});

test('deterministic-only mode renders an explicit "not available" notice for recommendations, not fabricated advice', () => {
  const { html } = renderReportModelToHtml(fullReportModel(), TEMPLATE);
  assert.match(html, /AI-authored recommendations require a configured IntelligenceProvider/);
});

test('a real IntelligenceProvider\'s insights (when present) fill executive_summary/recommendations instead of the deterministic-only notice', () => {
  const model = fullReportModel();
  model.intelligenceInsights.push({ id: 'i1', provider: 'fake', summary: 'Overall healthy listing with strong reviews.' });
  const { html } = renderReportModelToHtml(model, TEMPLATE);
  assert.match(html, /Overall healthy listing with strong reviews\./);
  assert.doesNotMatch(html, /AI-authored recommendations require/);
});

test('sparse data (no metrics/findings) still renders cleanly — "No data available." placeholders, not a crash', () => {
  const model = buildReportModel({
    identity: { platform: 'amazon', externalId: 'B0SPARSE01', canonicalUrl: null, marketplace: 'UNKNOWN' },
    listing: { title: null, brand: null, status: 'active' },
    analysisResult: { id: 'a1', analyzer: 'deterministic-v1', snapshotId: 's1', metrics: [], warnings: [] },
  });
  const { html, unresolvedPlaceholders } = renderReportModelToHtml(model, TEMPLATE);
  assert.deepEqual(unresolvedPlaceholders, []);
  assert.match(html, /No data available\./);
});

test('escapes HTML-significant characters in rendered fields (XSS-shaped title stays inert)', () => {
  const model = buildReportModel({
    identity: { platform: 'amazon', externalId: 'B0X', canonicalUrl: null, marketplace: 'UNKNOWN' },
    listing: { title: '<script>alert(1)</script>', brand: 'A & B "Brand"', status: 'active' },
    analysisResult: { id: 'a1', analyzer: 'deterministic-v1', snapshotId: 's1', metrics: [], warnings: [] },
  });
  const { html } = renderReportModelToHtml(model, TEMPLATE);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /A &amp; B &quot;Brand&quot;/);
});
