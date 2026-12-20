import { test } from 'node:test';
import assert from 'node:assert/strict';

import { synthesizeDecisions } from '../src/analysis/decision-analyzer.js';
import { createDecisionItem, createDecisionOutput } from '../src/domain/decision-output.js';

function metric({ key, state = 'AVAILABLE', value = null, evidenceIds = ['e1'] }) {
  return { key, state, value, evidenceIds };
}
function finding({ type, claim = 'claim', evidenceIds = ['ef1'] }) {
  return { finding_type: type, claim, evidence_ids: evidenceIds };
}
function subject({ id = 's1', findings = [], metrics = [] } = {}) {
  return { id, findings, metrics };
}

// --- domain primitives ---------------------------------------------------

test('createDecisionItem requires observation, opportunity, evidence, and a valid confidence', () => {
  const base = { observation: 'o', opportunity: 'op', evidenceIds: ['e1'], confidence: 'HIGH' };
  assert.throws(() => createDecisionItem({ ...base, observation: '' }), /observation/);
  assert.throws(() => createDecisionItem({ ...base, opportunity: '' }), /opportunity/);
  assert.throws(() => createDecisionItem({ ...base, evidenceIds: [] }), /evidence id/);
  assert.throws(() => createDecisionItem({ ...base, confidence: 'CERTAIN' }), /invalid confidence/);
  assert.doesNotThrow(() => createDecisionItem(base));
});

test('createDecisionOutput requires listingId, items array, and inputsUsed', () => {
  assert.throws(() => createDecisionOutput({ items: [], inputsUsed: {} }), /listingId/);
  assert.throws(() => createDecisionOutput({ listingId: 'l1', items: null, inputsUsed: {} }), /items array/);
  assert.throws(() => createDecisionOutput({ listingId: 'l1', items: [] }), /inputsUsed/);
});

// --- synthesizeDecisions: graceful degradation --------------------------

test('no findings, no competitor, no trajectory => zero items, but global missing-evidence is explicit (absence != evidence of absence)', () => {
  const result = synthesizeDecisions({ subject: subject() });
  assert.deepEqual(result.items, []);
  assert.ok(result.missingEvidence.includes('no competitor comparison was provided for this synthesis pass'));
  assert.ok(result.missingEvidence.includes('no customer review-theme evidence captured for this product'));
  assert.ok(result.missingEvidence.includes('no temporal trajectory available yet (fewer than 2 analyses, or none material)'));
  assert.deepEqual(result.inputsUsed, { product: true, competitor: false, customer: false, temporal: false });
});

test('customer evidence unavailable is recorded as MISSING, never silently treated as "no complaints"', () => {
  const s = subject({ metrics: [metric({ key: 'customer_theme_coverage', state: 'UNAVAILABLE' })] });
  const result = synthesizeDecisions({ subject: s });
  assert.equal(result.inputsUsed.customer, false);
  assert.ok(result.missingEvidence.some((m) => m.includes('no customer review-theme evidence')));
});

// --- rule: complaint + competitor disadvantage = HIGH confidence --------

test('a recurring complaint + a competitor leading on customer_satisfaction => HIGH confidence item citing both evidence sets', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint', claim: 'Packaging complaints recur.', evidenceIds: ['e-theme'] })],
  });
  const comparison = {
    subjects: [{ id: 's1', label: 'Demo Handmade Ceramic Mug' }, { id: 's2', label: 'Demo Mass-Market Ceramic Mug' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction (satisfied share)',
        state: 'AVAILABLE',
        leaderSubjectId: 's2',
        gap: 0.15,
        evidenceIds: ['e-dim'],
        values: [
          { subjectId: 's1', deltaClassification: 'DISADVANTAGE' },
          { subjectId: 's2', deltaClassification: 'ADVANTAGE' }
        ]
      },
    ],
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].confidence, 'HIGH');
  assert.deepEqual(result.items[0].evidenceIds.sort(), ['e-dim', 'e-theme']);
  // Found via a real rendered-browser usability pass: the context string
  // used to interpolate the leader's raw internal listing id (a UUID —
  // meaningless, unreadable prose) instead of its human-readable label.
  assert.match(result.items[0].context, /Demo Mass-Market Ceramic Mug/);
  assert.doesNotMatch(result.items[0].context, /s2/);
  assert.equal(result.items[0].missingEvidence.length, 0);
  assert.deepEqual(result.inputsUsed.competitor, true);
});

test('a recurring complaint with NO competitor comparison => MEDIUM confidence, missing-evidence + next-best-information populated', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const result = synthesizeDecisions({ subject: s, comparison: null });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].confidence, 'MEDIUM');
  assert.ok(result.items[0].missingEvidence.length > 0);
  assert.ok(result.items[0].nextBestInformation.length > 0);
});

test('a recurring complaint with a comparison that shows no rival advantage => MEDIUM, no fabricated competitor context', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [{ key: 'customer_satisfaction', state: 'UNAVAILABLE', leaderSubjectId: null, gap: null, evidenceIds: [] }],
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items[0].confidence, 'MEDIUM');
  assert.deepEqual(result.items[0].missingEvidence, []);
});

// --- rule: weak/poor customer_satisfaction metric, independent of theme evidence ---

test('a weak customer_satisfaction tier produces an item even with zero VoC evidence, correctly flagging WHY is missing', () => {
  const s = subject({
    metrics: [
      metric({ key: 'customer_satisfaction', value: { tier: 'weak', satisfiedShare: 0.55, dissatisfiedShare: 0.3 } }),
      metric({ key: 'customer_theme_coverage', state: 'UNAVAILABLE' }),
    ],
  });
  const result = synthesizeDecisions({ subject: s });
  const item = result.items.find((i) => i.observation.includes('weak'));
  assert.ok(item);
  assert.equal(item.confidence, 'MEDIUM');
  assert.ok(item.missingEvidence.some((m) => m.includes('not WHY')));
});

test('a strong customer_satisfaction tier produces no weak-satisfaction item', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'strong' } })] });
  const result = synthesizeDecisions({ subject: s });
  assert.equal(result.items.length, 0);
});

// --- rule: temporal-only escalation ---------------------------------------

test('an eroding rating trajectory with no other item becomes its own item, citing the current metric as evidence', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'solid' }, evidenceIds: ['e-cur'] })] });
  const ratingTrajectory = { health: 'eroding', rationale: 'Customer satisfaction declined over 3 captures.' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].temporalSignal, ratingTrajectory.rationale);
  assert.deepEqual(result.items[0].evidenceIds, ['e-cur']);
  assert.equal(result.inputsUsed.temporal, true);
});

test('an eroding trajectory attaches as temporalSignal to an existing complaint item instead of duplicating', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint' })],
    metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'solid' }, evidenceIds: ['e-cur'] })],
  });
  const ratingTrajectory = { health: 'eroding', rationale: 'declined' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].temporalSignal, 'declined');
});

test('a stable/improving trajectory never triggers the erosion item', () => {
  const s = subject();
  assert.equal(synthesizeDecisions({ subject: s, ratingTrajectory: { health: 'stable', rationale: 'x' } }).items.length, 0);
  assert.equal(synthesizeDecisions({ subject: s, ratingTrajectory: { health: 'improving', rationale: 'x' } }).items.length, 0);
});

test('same input in, same decision output out (deterministic, ignoring generated id/timestamp)', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const strip = (r) => r.items.map(({ id, ...rest }) => rest);
  assert.deepEqual(strip(synthesizeDecisions({ subject: s })), strip(synthesizeDecisions({ subject: s })));
});

// --- V5 Contract Tests ---------------------------------------------------

test('recurring negative theme + satisfaction DISADVANTAGE -> WEAKNESS (golden decision)', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint', claim: 'Packaging complaints recur.', evidenceIds: ['e-theme'] })],
  });
  const comparison = {
    subjects: [{ id: 's1', label: 'Demo Handmade Ceramic Mug' }, { id: 's2', label: 'Demo Mass-Market Ceramic Mug' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: 's2',
        gap: 0.15,
        evidenceIds: ['e-dim'],
        values: [
          { subjectId: 's1', deltaClassification: 'DISADVANTAGE' },
          { subjectId: 's2', deltaClassification: 'ADVANTAGE' }
        ]
      },
    ],
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(item.classification, 'WEAKNESS');
  assert.ok(item.expectedOutcome.includes('Subsequent observations show fewer negative theme signals and no further deterioration'), 'golden decision has bounded expectedOutcome');
  assert.deepEqual(item.verificationMetricKeys, ['customer_theme_coverage', 'customer_satisfaction'], 'golden decision has verified repository-native verificationMetricKeys');
  assert.equal(item.confidence, 'HIGH');
  assert.deepEqual(item.evidenceIds.sort(), ['e-dim', 'e-theme'], 'evidence IDs/provenance remain attached');
});

test('competitor PARITY does not create a false disadvantage context', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint', claim: 'Packaging complaints recur.', evidenceIds: ['e-theme'] })],
  });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: null,
        gap: 0,
        evidenceIds: ['e-dim'],
        values: [
          { subjectId: 's1', deltaClassification: 'PARITY' },
          { subjectId: 's2', deltaClassification: 'PARITY' }
        ]
      },
    ],
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(item.classification, 'WEAKNESS');
  assert.equal(item.confidence, 'MEDIUM', 'not high confidence since it is not a disadvantage');
  assert.ok(item.context.includes('did not show a clear rival advantage'));
});

test('competitor INCOMPARABLE does not create a false competitive claim', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint', claim: 'Packaging complaints recur.', evidenceIds: ['e-theme'] })],
  });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: null,
        gap: null,
        evidenceIds: ['e-dim'],
        values: [
          { subjectId: 's1', deltaClassification: 'INCOMPARABLE' },
          { subjectId: 's2', deltaClassification: 'INCOMPARABLE' }
        ]
      },
    ],
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(item.confidence, 'MEDIUM');
  assert.ok(item.context.includes('did not show a clear rival advantage'));
});

test('perspective correctness: subject A DISADVANTAGE / subject B ADVANTAGE cannot be confused', () => {
  // s1 has ADVANTAGE, s2 has DISADVANTAGE, but we are assessing s1. 
  // It should NOT find a disadvantage for s1!
  const s = subject({ id: 's1', findings: [finding({ type: 'recurring_customer_complaint' })] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: 's1',
        gap: 0.15,
        evidenceIds: ['e-dim'],
        values: [
          { subjectId: 's1', deltaClassification: 'ADVANTAGE' },
          { subjectId: 's2', deltaClassification: 'DISADVANTAGE' }
        ]
      },
    ],
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  const item = result.items[0];
  assert.equal(item.confidence, 'MEDIUM', 'should not pick up s2 disadvantage for s1');
});

test('complaint without competitor comparison remains evidence-safe (WEAKNESS with missingEvidence)', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_complaint' })] });
  const result = synthesizeDecisions({ subject: s, comparison: null });
  const item = result.items[0];
  assert.equal(item.classification, 'WEAKNESS');
  assert.deepEqual(item.verificationMetricKeys, ['customer_theme_coverage']);
  assert.ok(item.missingEvidence.includes('no competitor comparison was provided for this synthesis pass'));
  assert.ok(item.opportunity.includes('cannot yet be gauged against competitors'));
});

test('null classification remains possible when evidence does not justify taxonomy (temporal only item)', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'solid' }, evidenceIds: ['e-cur'] })] });
  const result = synthesizeDecisions({ subject: s, ratingTrajectory: { health: 'eroding', rationale: 'declined' } });
  const item = result.items[0];
  assert.equal(item.classification, null);
  assert.equal(item.expectedOutcome, null);
});

test('positive recurring customer theme produces bounded OPPORTUNITY (no comparison)', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise', claim: 'Customers love the look.', evidenceIds: ['e-praise'] })] });
  const result = synthesizeDecisions({ subject: s, comparison: null });
  assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(item.classification, 'OPPORTUNITY');
  assert.deepEqual(item.verificationMetricKeys, ['customer_theme_coverage']);
  assert.equal(item.confidence, 'MEDIUM');
  assert.ok(item.opportunity.includes('leveraging this recurring customer praise in product positioning or marketing'));
  assert.deepEqual(item.evidenceIds, ['e-praise']);
});

test('positive theme + satisfaction ADVANTAGE deduplicates into one ADVANTAGE decision', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise', claim: 'Love it.', evidenceIds: ['e-praise'] })] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: 's1',
        gap: 0.10,
        evidenceIds: ['e-sat'],
        values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }, { subjectId: 's2', deltaClassification: 'DISADVANTAGE' }]
      }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 1, 'Should deduplicate into a single item');
  const item = result.items[0];
  assert.equal(item.classification, 'ADVANTAGE');
  assert.deepEqual(item.evidenceIds.sort(), ['e-praise', 'e-sat']);
  assert.ok(item.context.includes('leads competitors by 0.1'));
});

test('competitor-relative favorable satisfaction alone produces pure ADVANTAGE', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: 's1',
        gap: 0.20,
        evidenceIds: ['e-sat'],
        values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }, { subjectId: 's2', deltaClassification: 'DISADVANTAGE' }]
      }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(item.classification, 'ADVANTAGE');
  assert.ok(item.observation.includes('leads competitors on "Customer satisfaction"'));
});

test('favorable discount and review-volume do not become ADVANTAGE', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2' }],
    dimensions: [
      {
        key: 'discount_relation',
        label: 'Discount',
        state: 'AVAILABLE',
        leaderSubjectId: 's1',
        gap: 0.20,
        values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }, { subjectId: 's2', deltaClassification: 'DISADVANTAGE' }]
      },
      {
        key: 'review_volume',
        label: 'Volume',
        state: 'AVAILABLE',
        leaderSubjectId: 's1',
        gap: 1000,
        values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }, { subjectId: 's2', deltaClassification: 'DISADVANTAGE' }]
      }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 0, 'No pure advantage generated for discount or volume');
});

test('PARITY does not produce ADVANTAGE/THREAT', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: null,
        gap: 0,
        values: [{ subjectId: 's1', deltaClassification: 'PARITY' }, { subjectId: 's2', deltaClassification: 'PARITY' }]
      }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 0);
});

test('INCOMPARABLE does not produce competitor-relative decision', () => {
  const s = subject({ findings: [] });
  const comparison = {
    subjects: [{ id: 's1' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        state: 'AVAILABLE',
        leaderSubjectId: null,
        gap: null,
        values: [{ subjectId: 's1', deltaClassification: 'INCOMPARABLE' }, { subjectId: 's2', deltaClassification: 'INCOMPARABLE' }]
      }
    ]
  };
  const result = synthesizeDecisions({ subject: s, comparison });
  assert.equal(result.items.length, 0);
});

test('improving trajectory does not create causal claims but attaches to positive decisions', () => {
  const s = subject({ findings: [finding({ type: 'recurring_customer_praise' })] });
  const ratingTrajectory = { health: 'improving', rationale: 'It got better.' };
  const result = synthesizeDecisions({ subject: s, ratingTrajectory, comparison: null });
  assert.equal(result.items[0].temporalSignal, 'It got better.');
  assert.ok(!result.items[0].observation.includes('because'));
});
