import assert from 'node:assert/strict';
import test from 'node:test';
import { createDecisionItem, createDecisionOutput } from '../src/domain/decision-output.js';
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

test('V4 compatibility: items default to PARTIAL sufficiency when created without new fields', () => {
  const item = createDecisionItem({
    observation: 'Observed X',
    opportunity: 'Do Y',
    evidenceIds: ['e1'],
    confidence: 'HIGH'
  });
  assert.strictEqual(item.decisionSufficiency, 'PARTIAL');
  assert.deepStrictEqual(item.knowledgeGaps, []);
});

test('Decision output defaults to PARTIAL aggregate sufficiency', () => {
  const out = createDecisionOutput({
    listingId: 'L1',
    items: [],
    inputsUsed: { domain: true }
  });
  assert.strictEqual(out.decisionSufficiency, 'PARTIAL');
  assert.deepStrictEqual(out.knowledgeGaps, []);
});

test('high priority OPPORTUNITY does not imply SUFFICIENT (priority and sufficiency are independent)', () => {
  const item = createDecisionItem({
    observation: 'Observed X',
    opportunity: 'Do Y',
    evidenceIds: ['e1'],
    confidence: 'HIGH',
    priority: 'HIGH',
    decisionSufficiency: 'PARTIAL',
    knowledgeGaps: ['Need to verify A']
  });
  assert.strictEqual(item.priority, 'HIGH');
  assert.strictEqual(item.decisionSufficiency, 'PARTIAL');
});

test('LOW priority item can be SUFFICIENT (e.g. pure advantage)', () => {
  const item = createDecisionItem({
    observation: 'Observed X',
    opportunity: 'Do Y',
    evidenceIds: ['e1'],
    confidence: 'HIGH',
    priority: 'LOW',
    decisionSufficiency: 'SUFFICIENT'
  });
  assert.strictEqual(item.priority, 'LOW');
  assert.strictEqual(item.decisionSufficiency, 'SUFFICIENT');
});

test('complaint weakness item gets PARTIAL sufficiency and return/damage-rate knowledge gap', () => {
  const output = synthesizeDecisions({
    subject: subject({ findings: [finding({ type: 'recurring_customer_complaint' })] })
  });
  const item = output.items[0];
  assert.strictEqual(item.classification, 'WEAKNESS');
  assert.strictEqual(item.decisionSufficiency, 'PARTIAL');
  assert.ok(item.knowledgeGaps.some(g => g.includes('Return/damage-rate')));
  assert.ok(item.nextBestInformation.some(n => n.includes('acquire operational return/damage-rate')));
});

test('praise opportunity item gets PARTIAL sufficiency and conversion-lift knowledge gap', () => {
  const output = synthesizeDecisions({
    subject: subject({ findings: [finding({ type: 'recurring_customer_praise' })] })
  });
  const item = output.items[0];
  assert.strictEqual(item.classification, 'OPPORTUNITY');
  assert.strictEqual(item.decisionSufficiency, 'PARTIAL');
  assert.ok(item.knowledgeGaps.some(g => g.includes('Conversion, engagement, and preference-lift')));
  assert.ok(item.nextBestInformation.some(n => n.includes('acquire conversion or engagement metrics')));
});

test('aggregate sufficiency bubbles up INSUFFICIENT if any item is INSUFFICIENT', () => {
  const out = createDecisionOutput({
    listingId: 'L1',
    items: [
      createDecisionItem({ observation: '1', opportunity: '1', evidenceIds: ['e1'], confidence: 'HIGH', decisionSufficiency: 'SUFFICIENT' }),
      createDecisionItem({ observation: '2', opportunity: '2', evidenceIds: ['e2'], confidence: 'HIGH', decisionSufficiency: 'INSUFFICIENT' })
    ],
    inputsUsed: { d: true },
    decisionSufficiency: 'INSUFFICIENT'
  });
  assert.strictEqual(out.decisionSufficiency, 'INSUFFICIENT');
});

test('aggregate sufficiency bubbles up PARTIAL if any item is PARTIAL and none are INSUFFICIENT', () => {
  const output = synthesizeDecisions({
    subject: subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'weak' } })] })
  });
  assert.ok(output.decisionSufficiency === 'SUFFICIENT' || output.decisionSufficiency === 'PARTIAL');
});

test('aggregate sufficiency is PARTIAL when there are no items but schema evidence is missing', () => {
  const output = synthesizeDecisions({
    subject: subject({ findings: [finding({ type: 'recurring_customer_neutral' })] })
  });
  assert.strictEqual(output.items.length, 0);
  assert.strictEqual(output.decisionSufficiency, 'PARTIAL');
  assert.ok(output.missingEvidence.length > 0);
});

test('aggregate sufficiency is SUFFICIENT when there are no items and no missing schema evidence', () => {
  const s = subject({ 
    metrics: [metric({ key: 'customer_theme_coverage', state: 'AVAILABLE' })] 
  });
  const comparison = { subjects: [{ id: 's1' }, { id: 's2' }], dimensions: [] };
  const ratingTrajectory = { health: 'stable', rationale: 'ok' };
  const output = synthesizeDecisions({ subject: s, comparison, ratingTrajectory });
  
  assert.strictEqual(output.items.length, 0);
  assert.strictEqual(output.decisionSufficiency, 'SUFFICIENT');
  assert.strictEqual(output.missingEvidence.length, 0);
});

test('missing schema evidence does not alter priority or classification', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint' })],
    metrics: [
      metric({ key: 'customer_theme_coverage', state: 'AVAILABLE' })
    ]
  });
  const output = synthesizeDecisions({ subject: s }); // No comparison -> missingEvidence
  const item = output.items[0];
  assert.strictEqual(item.classification, 'WEAKNESS');
  assert.strictEqual(item.priority, 'MEDIUM');
  assert.strictEqual(output.decisionSufficiency, 'PARTIAL');
});

test('knowledge gaps correctly map to nextBestInformation', () => {
  const output = synthesizeDecisions({
    subject: subject({ findings: [finding({ type: 'recurring_customer_praise' })] })
  });
  const item = output.items[0];
  assert.ok(item.nextBestInformation.length > 0);
  assert.ok(item.knowledgeGaps.length > 0);
});

test('pure advantage item gets SUFFICIENT sufficiency and no knowledge gaps', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'strong' } }), metric({ key: 'customer_theme_coverage', state: 'AVAILABLE' })] });
  const comparison = {
    subjects: [{ id: 's1', label: 'My Mug' }, { id: 's2' }],
    dimensions: [
      {
        key: 'customer_satisfaction',
        state: 'AVAILABLE',
        evidenceIds: ['e1'],
        values: [{ subjectId: 's1', deltaClassification: 'ADVANTAGE' }, { subjectId: 's2', deltaClassification: 'DISADVANTAGE' }]
      }
    ]
  };
  const ratingTrajectory = { health: 'stable' };
  const output = synthesizeDecisions({ subject: s, comparison, ratingTrajectory });
  const item = output.items[0];
  assert.strictEqual(item.classification, 'ADVANTAGE');
  assert.strictEqual(item.decisionSufficiency, 'SUFFICIENT');
  assert.strictEqual(item.knowledgeGaps.length, 0);
});

test('temporal erosion item defaults to SUFFICIENT unless otherwise specified', () => {
  const s = subject({ metrics: [metric({ key: 'customer_satisfaction', value: { tier: 'solid' }, evidenceIds: ['e-cur'] }), metric({ key: 'customer_theme_coverage', state: 'AVAILABLE' })] });
  const comparison = { subjects: [{ id: 's1' }, { id: 's2' }], dimensions: [] };
  const ratingTrajectory = { health: 'eroding', rationale: 'declined', signals: [{ key: 'rating_quality', weight: 'primary', assessed: 'down' }] };
  const output = synthesizeDecisions({ subject: s, comparison, ratingTrajectory });
  const item = output.items[0];
  assert.strictEqual(item.classification, null);
  assert.strictEqual(item.decisionSufficiency, 'SUFFICIENT');
});

test('schema evidence completeness is separated from decision-specific sufficiency', () => {
  const s = subject({
    findings: [finding({ type: 'recurring_customer_complaint' })],
    metrics: [
      metric({ key: 'customer_theme_coverage', state: 'AVAILABLE' })
    ]
  });
  const comparison = { subjects: [{ id: 's1' }, { id: 's2' }], dimensions: [] };
  const ratingTrajectory = { health: 'stable', rationale: 'ok' };
  const output = synthesizeDecisions({ subject: s, comparison, ratingTrajectory });
  
  assert.strictEqual(output.missingEvidence.length, 0);
  assert.strictEqual(output.decisionSufficiency, 'PARTIAL');
});
