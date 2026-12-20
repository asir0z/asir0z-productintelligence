import { test } from 'node:test';
import assert from 'node:assert/strict';

import { synthesizeDecisions } from '../src/analysis/decision-analyzer.js';

function metric({ key, state = 'AVAILABLE', value = null, evidenceIds = ['e1'] }) {
  return { key, state, value, evidenceIds };
}
function finding({ type, claim = 'claim', evidenceIds = ['ef1'] }) {
  return { finding_type: type, claim, evidence_ids: evidenceIds };
}
function subject({ id = 's1', findings = [], metrics = [] } = {}) {
  return { id, findings, metrics };
}

// 1. WEAKNESS (disadvantage) is HIGH
test('WEAKNESS with competitor disadvantage has HIGH priority and explicit reasons', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2', label: 'Other' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: 's2',
        gap: 0.1,
        evidenceIds: ['e2'],
        values: [{ subjectId: 's1', deltaClassification: 'DISADVANTAGE' }]
      }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items[0].priority, 'HIGH');
  assert.ok(result.items[0].priorityReasons.includes('RECURRING_NEGATIVE_CUSTOMER_SIGNAL'));
  assert.ok(result.items[0].priorityReasons.includes('COMPETITIVE_DISADVANTAGE'));
});

// 2. WEAKNESS (no comparison) is MEDIUM
test('WEAKNESS without comparison has MEDIUM priority', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const result = synthesizeDecisions({ subject: s, comparison: null });
  assert.equal(result.items[0].priority, 'MEDIUM');
  assert.ok(result.items[0].priorityReasons.includes('RECURRING_NEGATIVE_CUSTOMER_SIGNAL'));
  assert.ok(!result.items[0].priorityReasons.includes('COMPETITIVE_DISADVANTAGE'));
});

// 3. WEAK_SATISFACTION is HIGH
test('WEAK_SATISFACTION has HIGH priority', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'weak', satisfiedShare: 0.2, dissatisfiedShare: 0.8 } })] });
  const result = synthesizeDecisions({ subject: s });
  assert.equal(result.items[0].priority, 'HIGH');
  assert.ok(result.items[0].priorityReasons.includes('WEAK_SATISFACTION_SIGNAL'));
});

// 4. OPPORTUNITY is MEDIUM
test('OPPORTUNITY has MEDIUM priority', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise' })] });
  const result = synthesizeDecisions({ subject: s, comparison: null });
  assert.equal(result.items[0].priority, 'MEDIUM');
  assert.ok(result.items[0].priorityReasons.includes('RECURRING_POSITIVE_CUSTOMER_SIGNAL'));
});

// 5. ADVANTAGE (praise + comparison) is MEDIUM
test('ADVANTAGE with customer praise has MEDIUM priority', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise' })] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'AVAILABLE', evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }] }]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items[0].priority, 'MEDIUM');
  assert.ok(result.items[0].priorityReasons.includes('RECURRING_POSITIVE_CUSTOMER_SIGNAL'));
  assert.ok(result.items[0].priorityReasons.includes('COMPETITIVE_ADVANTAGE'));
});

// 6. ADVANTAGE (pure) is LOW
test('pure ADVANTAGE has LOW priority', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'AVAILABLE', evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }] }]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items[0].priority, 'LOW');
  assert.deepEqual(result.items[0].priorityReasons, ['COMPETITIVE_ADVANTAGE']);
});

// 7. ERODING trajectory only is MEDIUM
test('ERODING trajectory only has MEDIUM priority', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'good', satisfiedShare: 0.8, dissatisfiedShare: 0.2 } })] });
  const ratingTrajectory = { health: 'eroding', rationale: 'It got worse.' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory });
  assert.equal(result.items[0].priority, 'MEDIUM');
  assert.deepEqual(result.items[0].priorityReasons, ['ERODING_TRAJECTORY']);
});

// 8. ERODING adds reason to WEAKNESS
test('ERODING trajectory adds ERODING_TRAJECTORY reason to WEAKNESS', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const ratingTrajectory = { health: 'eroding', rationale: 'Worse' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory, comparison: null });
  assert.equal(result.items[0].priority, 'MEDIUM');
  assert.ok(result.items[0].priorityReasons.includes('ERODING_TRAJECTORY'));
  assert.ok(result.items[0].priorityReasons.includes('RECURRING_NEGATIVE_CUSTOMER_SIGNAL'));
});

// 9. ERODING adds reason to WEAK_SATISFACTION
test('ERODING trajectory adds reason to weak satisfaction', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'weak', satisfiedShare: 0.2, dissatisfiedShare: 0.8 } })] });
  const ratingTrajectory = { health: 'eroding', rationale: 'Worse' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory });
  assert.equal(result.items[0].priority, 'HIGH');
  assert.ok(result.items[0].priorityReasons.includes('ERODING_TRAJECTORY'));
});

// 10. IMPROVING adds reason to OPPORTUNITY
test('IMPROVING trajectory adds IMPROVING_TRAJECTORY reason to OPPORTUNITY', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise' })] });
  const ratingTrajectory = { health: 'improving', rationale: 'Better' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory, comparison: null });
  assert.ok(result.items[0].priorityReasons.includes('IMPROVING_TRAJECTORY'));
});

// 11. WEAKNESS outranks OPPORTUNITY
test('WEAKNESS outranks OPPORTUNITY (HIGH > MEDIUM)', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' }), finding({ type: 'recurring_customer_praise' })] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2', label: 'Other' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'AVAILABLE', leaderSubjectId: 's2', gap: 0.1, evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'DISADVANTAGE' }] }]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].classification, 'WEAKNESS');
  assert.equal(result.items[1].classification, 'OPPORTUNITY'); 
});

// 12. OPPORTUNITY outranks pure ADVANTAGE
test('OPPORTUNITY outranks pure ADVANTAGE (MEDIUM > LOW)', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise' })] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [
      { key: 'customer_satisfaction', state: 'AVAILABLE', evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }] },
      { key: 'rating_quality', state: 'AVAILABLE', evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }] }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  // praise_advantage is MEDIUM, pure_advantage is LOW
  assert.equal(result.items[0].priority, 'MEDIUM');
  assert.equal(result.items[1].priority, 'LOW');
});

// 13. Equal-priority ties break on semantics, never on the random item id
test('Deterministic semantic tie-breaker: order is independent of random ids', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'weak', satisfiedShare: 0.2, dissatisfiedShare: 0.8 } })], findings: [finding({ type: 'recurring_customer_complaint' })] });
  const comparison = {
    subjects: [{ id: 's1', label: 'Mine' }, { id: 's2', label: 'Other' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'AVAILABLE', leaderSubjectId: 's2', gap: 0.1, evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'DISADVANTAGE' }] }]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 2);
  // Both are HIGH. Order follows the semantic key, repeated synthesis yields
  // fresh ids but the same order.
  const order = (r) => r.items.map((i) => `${i.classification}|${i.messageKey}`);
  const runs = Array.from({ length: 5 }, () => synthesizeDecisions({ subject: s, comparison }));
  for (const r of runs) assert.deepEqual(order(r), order(result));
  assert.notDeepEqual(runs.map((r) => r.items[0].id), runs.map(() => result.items[0].id), 'ids are fresh per synthesis');
  assert.deepEqual(order(result), ['WEAKNESS|complaint_disadvantage', 'WEAKNESS|weak_satisfaction']);
});

// 14. PARITY does not create priority urgency
test('PARITY does not create urgency items', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'AVAILABLE', evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'PARITY' }, { subjectId: 's2', deltaClassification: 'PARITY' }] }]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 0);
});

// 15. INCOMPARABLE does not create priority urgency
test('INCOMPARABLE does not create urgency items', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'AVAILABLE', evidenceIds: ['e2'], values: [{ subjectId: 's1', deltaClassification: 'INCOMPARABLE' }, { subjectId: 's2', deltaClassification: 'INCOMPARABLE' }] }]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 0);
});
