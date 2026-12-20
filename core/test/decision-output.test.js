import test from 'node:test';
import assert from 'node:assert';
import { createDecisionItem, DECISION_CLASSIFICATIONS } from '../src/domain/decision-output.js';

const base = {
  observation: 'observation text',
  opportunity: 'opportunity text',
  evidenceIds: ['e1'],
  confidence: 'HIGH'
};

test('existing pre-V5 DecisionItem construction remains compatible (absent classification & expectedOutcome)', () => {
  const item = createDecisionItem(base);
  assert.strictEqual(item.classification, null, 'absent classification defaults to null honestly');
  assert.strictEqual(item.expectedOutcome, null, 'absent expectedOutcome defaults to null honestly');
  assert.deepStrictEqual(item.verificationMetricKeys, [], 'absent verificationMetricKeys defaults to empty array');
});

test('absent classification handled according to migration-safe design', () => {
  const item = createDecisionItem(base);
  assert.strictEqual(item.classification, null);
});

test('absent expectedOutcome remains absent/null honestly', () => {
  const item = createDecisionItem(base);
  assert.strictEqual(item.expectedOutcome, null);
});

DECISION_CLASSIFICATIONS.forEach(cls => {
  test(`valid ${cls} classification accepted`, () => {
    const item = createDecisionItem({ ...base, classification: cls });
    assert.strictEqual(item.classification, cls);
  });
});

test('invalid classification rejected', () => {
  assert.throws(() => createDecisionItem({ ...base, classification: 'INVALID' }), /invalid classification/);
  assert.throws(() => createDecisionItem({ ...base, classification: '' }), /invalid classification/);
});

test('expectedOutcome accepted', () => {
  const item = createDecisionItem({ ...base, expectedOutcome: 'Increase customer satisfaction' });
  assert.strictEqual(item.expectedOutcome, 'Increase customer satisfaction');
});

test('invalid expectedOutcome rejected', () => {
  assert.throws(() => createDecisionItem({ ...base, expectedOutcome: '' }), /non-empty expectedOutcome/);
  assert.throws(() => createDecisionItem({ ...base, expectedOutcome: 123 }), /non-empty expectedOutcome/);
});

test('one verification metric accepted', () => {
  const item = createDecisionItem({ ...base, verificationMetricKeys: ['customer_satisfaction'] });
  assert.deepStrictEqual(item.verificationMetricKeys, ['customer_satisfaction']);
});

test('multiple verification metrics accepted', () => {
  const item = createDecisionItem({ ...base, verificationMetricKeys: ['customer_satisfaction', 'customer_theme_coverage'] });
  assert.deepStrictEqual(item.verificationMetricKeys, ['customer_satisfaction', 'customer_theme_coverage']);
});

test('malformed verification metric input rejected where appropriate', () => {
  assert.throws(() => createDecisionItem({ ...base, verificationMetricKeys: 'not-an-array' }), /verificationMetricKeys to be an array/);
  assert.throws(() => createDecisionItem({ ...base, verificationMetricKeys: [''] }), /contain only non-empty strings/);
  assert.throws(() => createDecisionItem({ ...base, verificationMetricKeys: [123] }), /contain only non-empty strings/);
});

test('default priority is LOW', () => {
  const item = createDecisionItem(base);
  assert.strictEqual(item.priority, 'LOW');
  assert.deepStrictEqual(item.priorityReasons, []);
});

test('valid priorities accepted', () => {
  const item = createDecisionItem({ ...base, priority: 'HIGH', priorityReasons: ['reason'] });
  assert.strictEqual(item.priority, 'HIGH');
  assert.deepStrictEqual(item.priorityReasons, ['reason']);
});

test('invalid priority rejected', () => {
  assert.throws(() => createDecisionItem({ ...base, priority: 'INVALID' }), /invalid priority/);
});

test('invalid priorityReasons rejected', () => {
  assert.throws(() => createDecisionItem({ ...base, priority: 'LOW', priorityReasons: 'not-an-array' }), /priorityReasons to be an array/);
  assert.throws(() => createDecisionItem({ ...base, priority: 'LOW', priorityReasons: [''] }), /priorityReasons to contain only non-empty strings/);
  assert.throws(() => createDecisionItem({ ...base, priority: 'LOW', priorityReasons: [123] }), /priorityReasons to contain only non-empty strings/);
});

test('default decisionSufficiency is PARTIAL', () => {
  const item = createDecisionItem(base);
  assert.strictEqual(item.decisionSufficiency, 'PARTIAL');
  assert.deepStrictEqual(item.knowledgeGaps, []);
});

test('valid decisionSufficiency accepted', () => {
  const item = createDecisionItem({ ...base, decisionSufficiency: 'SUFFICIENT', knowledgeGaps: ['gap'] });
  assert.strictEqual(item.decisionSufficiency, 'SUFFICIENT');
  assert.deepStrictEqual(item.knowledgeGaps, ['gap']);
});

test('invalid decisionSufficiency rejected', () => {
  assert.throws(() => createDecisionItem({ ...base, decisionSufficiency: 'INVALID' }), /invalid decisionSufficiency/);
});

test('invalid knowledgeGaps rejected', () => {
  assert.throws(() => createDecisionItem({ ...base, knowledgeGaps: 'not-an-array' }), /knowledgeGaps to be an array/);
  assert.throws(() => createDecisionItem({ ...base, knowledgeGaps: [''] }), /knowledgeGaps to contain only non-empty strings/);
  assert.throws(() => createDecisionItem({ ...base, knowledgeGaps: [123] }), /knowledgeGaps to contain only non-empty strings/);
});
