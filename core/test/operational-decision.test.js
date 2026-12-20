import { test } from 'node:test';
import assert from 'node:assert/strict';

import { synthesizeDecisions } from '../src/analysis/decision-analyzer.js';
import { localizeDecisionOutput } from '../src/rendering/decision-i18n.js';
import { buildReportSections, renderReportText } from '../src/rendering/report-export.js';

const complaint = {
  finding_type: 'recurring_customer_complaint',
  claim: 'Recurring customer complaint theme "packaging": boxes arrive damaged.',
  evidence_ids: ['ef1'],
};
const returnRate = (state) => ({
  key: 'return_rate',
  state,
  value: state === 'AVAILABLE' ? { ratio: 13, returns: 65, sales: 500 } : null,
  evidenceIds: ['op1'],
});
const decide = (metrics) => synthesizeDecisions({ subject: { id: 's1', findings: [complaint], metrics }, comparison: null, ratingTrajectory: null });

test('without return_rate the complaint item is unchanged and the operational gap stays open', () => {
  for (const metrics of [[], [returnRate('UNAVAILABLE')]]) {
    const [item] = decide(metrics).items;
    assert.deepEqual(item.knowledgeGaps, ['Return/damage-rate or operational incidence evidence is unavailable; the complaint theme is supported but its true commercial scale is unknown.']);
    assert.deepEqual(item.verificationMetricKeys, ['customer_theme_coverage']);
    assert.deepEqual(item.evidenceIds, ['ef1']);
    assert.ok(!item.sourceDomains.includes('operational'));
    assert.equal(item.decisionSufficiency, 'PARTIAL');
  }
});

test('with return_rate the gap narrows to attribution, cites operational evidence, and stays PARTIAL', () => {
  const output = decide([returnRate('AVAILABLE')]);
  const [item] = output.items;
  assert.deepEqual(item.evidenceIds, ['ef1', 'op1']);
  assert.deepEqual(item.verificationMetricKeys, ['customer_theme_coverage', 'return_rate']);
  assert.ok(item.sourceDomains.includes('operational'));
  assert.equal(item.knowledgeGaps.length, 1);
  assert.match(item.knowledgeGaps[0], /^Operational return rate is 13% \(65 returned of 500 sold/);
  assert.match(item.knowledgeGaps[0], /not attributed by reason/);
  assert.ok(item.nextBestInformation.some((s) => s.includes('return-reason attribution')));
  // COMMERCIAL METRIC != DECISION SUFFICIENT; COMMERCIAL METRIC != CAUSAL PROOF
  assert.equal(item.decisionSufficiency, 'PARTIAL');
  assert.equal(output.decisionSufficiency, 'PARTIAL');
  assert.equal(item.confidence, 'MEDIUM');
  assert.equal(item.priority, 'MEDIUM');
  // the unrelated competitor gap is preserved
  assert.deepEqual(item.missingEvidence, ['no competitor comparison was provided for this synthesis pass']);
});

test('operational source domain renders in English and Turkish without raw keys or undefined', () => {
  const decision = decide([returnRate('AVAILABLE')]);
  const reportModel = {
    identity: { platform: 'amazon', externalId: 'B0TEST', marketplace: 'US' },
    summary: { title: 'Test product' },
    metrics: [],
    findings: [],
    customerThemes: [],
    sourceMetadata: { intelligenceMode: 'DETERMINISTIC_ONLY', warnings: [] },
  };
  for (const [locale, label] of [['en', 'Operational'], ['tr', 'Operasyonel']]) {
    const localized = localizeDecisionOutput(decision, { reportModel }, locale);
    const text = renderReportText(buildReportSections({ reportModel, decision: { decision: localized, comparison: null, evidence: {} } }, { locale }));
    assert.ok(text.toUpperCase().includes(label.toUpperCase()), `${locale} domain label`);
    assert.ok(!text.includes('decision.domain.'), `${locale} raw key`);
    assert.ok(!text.includes('undefined'), `${locale} undefined`);
  }
});
