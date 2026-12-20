import { test } from 'node:test';
import assert from 'node:assert/strict';

import { synthesizeDecisions } from '../src/analysis/decision-analyzer.js';
import { compareListings } from '../src/analysis/comparison-analyzer.js';
import { localizeDecisionItem, localizeDecisionOutput } from '../src/rendering/decision-i18n.js';

function metric({ key, state = 'AVAILABLE', value = null, evidenceIds = ['e1'] }) {
  return { key, state, value, evidenceIds };
}

function finding({ findingType, claim, evidenceIds = ['ef1'] }) {
  return { finding_type: findingType, claim, evidence_ids: evidenceIds };
}

const reportModelCtx = { metrics: [], customerThemes: [] };

test('EN returns the exact same object reference for both item and output — zero recomposition cost, byte parity', () => {
  const decision = synthesizeDecisions({
    subject: { id: 's1', findings: [], metrics: [] },
    comparison: null,
    ratingTrajectory: null,
  });
  assert.equal(localizeDecisionOutput(decision, { reportModel: reportModelCtx }, 'en'), decision);
});

test('complaint_no_comparison: opportunity localizes from a static key; missingEvidence/nextBestInformation localize via exact-phrase lookup', () => {
  const subject = {
    id: 's1',
    findings: [finding({ findingType: 'recurring_customer_complaint', claim: 'Recurring customer complaint theme "packaging" (2 quoted review fragments): boxes arrive damaged.' })],
    metrics: [],
  };
  const decision = synthesizeDecisions({ subject, comparison: null, ratingTrajectory: null });
  const item = decision.items.find((i) => i.messageKey === 'complaint_no_comparison');
  assert.ok(item);
  const loc = localizeDecisionItem(item, { reportModel: { metrics: [], customerThemes: [] } }, 'tr');
  assert.equal(loc.confidence, item.confidence); // MEDIUM — analytical state untouched
  assert.deepEqual(loc.evidenceIds, item.evidenceIds); // evidence ids untouched
  assert.match(loc.opportunity, /rakiplere kıyasla/);
  assert.equal(loc.missingEvidence[0], 'bu sentez geçişi için rakip karşılaştırması sağlanmadı');
  assert.equal(loc.nextBestInformation[0], 'aynı ölçütte bilinen rakiplere karşı bir Rakip Analizi karşılaştırması çalıştırın');
});

test('complaint_disadvantage (HIGH): context/opportunity recompose the dimension label + gap; the competitor product label stays verbatim (never translated)', () => {
  const a = { id: 's1', label: 'Demo Handmade Ceramic Mug', metrics: [metric({ key: 'customer_satisfaction', value: { satisfiedShare: 0.82 } })] };
  const b = { id: 's2', label: 'Demo Mass-Market Ceramic Mug', metrics: [metric({ key: 'customer_satisfaction', value: { satisfiedShare: 0.9 } })] };
  const { dimensions, subjects } = { ...compareListings({ subjects: [a, b] }), subjects: [a, b] };
  const comparison = { subjects, dimensions };

  const subject = {
    id: 's1',
    findings: [finding({ findingType: 'recurring_customer_complaint', claim: 'Recurring customer complaint theme "packaging": boxes arrive damaged.' })],
    metrics: a.metrics,
  };
  const decision = synthesizeDecisions({ subject, comparison, ratingTrajectory: null });
  const item = decision.items.find((i) => i.messageKey === 'complaint_disadvantage');
  assert.ok(item);
  assert.equal(item.confidence, 'HIGH');

  const loc = localizeDecisionItem(item, { reportModel: { metrics: [], customerThemes: [] } }, 'tr');
  assert.equal(loc.confidence, 'HIGH');
  assert.match(loc.context, /Demo Mass-Market Ceramic Mug/); // product label verbatim
  assert.doesNotMatch(loc.context, /^On "/); // English frame gone
  assert.match(loc.context, /Müşteri memnuniyeti/); // dimension label localized
  assert.match(loc.opportunity, /altında yatan nedeni araştırıp giderin/);
});

test('weak_satisfaction: observation recomposes tier + percentages from messageParams, tier goes through the enum map', () => {
  const subject = {
    id: 's1',
    findings: [],
    metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'weak', satisfiedShare: 0.4, dissatisfiedShare: 0.5 }, evidenceIds: ['ev1'] })],
  };
  const decision = synthesizeDecisions({ subject, comparison: null, ratingTrajectory: null });
  const item = decision.items.find((i) => i.messageKey === 'weak_satisfaction');
  assert.ok(item);
  const loc = localizeDecisionItem(item, { reportModel: { metrics: [], customerThemes: [] } }, 'tr');
  assert.match(loc.observation, /zayıf/);
  assert.match(loc.observation, /%40/);
  assert.match(loc.observation, /%50/);
  assert.match(loc.opportunity, /Zayıf memnun\/memnun değil/);
});

test('temporal_only: observation/temporalSignal reuse the trajectory-rationale recomposition (shared with report-export.js)', () => {
  const ratingTrajectory = {
    health: 'eroding',
    rationale: 'Rating quality 4.8 -> 4.1 (-0.7) - declined over 2 observations.',
    observations: 2,
    spanHours: 5,
    signals: [{ key: 'rating_quality', label: 'Rating quality', weight: 'primary', assessed: 'down', first: 4.8, last: 4.1, unit: null, netChange: { abs: -0.7 } }],
  };
  const subject = {
    id: 's1',
    findings: [],
    metrics: [metric({ key: 'rating_quality', value: { rating: 4.1 }, evidenceIds: ['ev1'] })],
  };
  const decision = synthesizeDecisions({ subject, comparison: null, ratingTrajectory });
  const item = decision.items.find((i) => i.messageKey === 'temporal_only');
  assert.ok(item);
  const loc = localizeDecisionItem(item, { reportModel: { metrics: [], customerThemes: [] } }, 'tr');
  assert.match(loc.observation, /geriledi/); // eroding -> "declined"
  assert.equal(loc.observation, loc.temporalSignal); // same rationale in both fields, as in EN
  assert.match(loc.opportunity, /Düşüş eğilimini açıklayabilecek/);
});

test('an item with no messageKey (future/unknown) falls back to its own EN fields untouched, never throws', () => {
  const item = {
    id: 'x',
    observation: 'some observation',
    context: 'some context',
    opportunity: 'some opportunity',
    temporalSignal: null,
    confidence: 'LOW',
    evidenceIds: ['e1'],
    missingEvidence: [],
    nextBestInformation: [],
    sourceDomains: [],
    messageKey: null,
    messageParams: null,
  };
  const loc = localizeDecisionItem(item, { reportModel: reportModelCtx }, 'tr');
  assert.equal(loc.observation, item.observation);
  assert.equal(loc.context, item.context);
  assert.equal(loc.opportunity, item.opportunity);
});

test('localizeDecisionOutput also localizes the whole-pass missingEvidence/nextBestInformation, distinctly from any per-item phrasing', () => {
  const decision = synthesizeDecisions({ subject: { id: 's1', findings: [], metrics: [] }, comparison: null, ratingTrajectory: null });
  const loc = localizeDecisionOutput(decision, { reportModel: reportModelCtx }, 'tr');
  assert.ok(loc.missingEvidence.includes('bu sentez geçişi için rakip karşılaştırması sağlanmadı'));
  assert.ok(loc.nextBestInformation.includes('bilinen rakiplere karşı bir Rakip Analizi karşılaştırması çalıştırın'));
  // decision-level phrasing lacks "aynı ölçütte" — distinct from the item-level phrase tested above
  assert.ok(!loc.nextBestInformation.some((s) => s.includes('aynı ölçütte')));
});
