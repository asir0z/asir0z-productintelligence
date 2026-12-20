import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createFindingDraft, FINDING_IMPORTANCE } from '../src/domain/finding.js';

test('requires at least one evidence id — a finding must be evidence-backed', () => {
  assert.throws(
    () => createFindingDraft({ findingType: 'x', claim: 'y', evidenceIds: [] }),
    /must cite at least one evidence id/
  );
});

test('requires findingType and claim', () => {
  assert.throws(() => createFindingDraft({ findingType: '', claim: 'y', evidenceIds: ['e1'] }), /findingType/);
  assert.throws(() => createFindingDraft({ findingType: 'x', claim: '', evidenceIds: ['e1'] }), /claim/);
});

test('rejects an importance outside the closed vocabulary', () => {
  assert.throws(
    () => createFindingDraft({ findingType: 'x', claim: 'y', importance: 'URGENT', evidenceIds: ['e1'] }),
    /invalid importance/
  );
  for (const importance of FINDING_IMPORTANCE) {
    assert.doesNotThrow(() => createFindingDraft({ findingType: 'x', claim: 'y', importance, evidenceIds: ['e1'] }));
  }
});

test('produces the exact shape repository.js#createFinding expects', () => {
  const draft = createFindingDraft({
    findingType: 'notable_discount',
    claim: 'Priced below list.',
    importance: 'LOW',
    confidence: 0.9,
    method: 'deterministic-v1:discount_relation',
    evidenceIds: ['e1', 'e2'],
  });
  assert.deepEqual(draft, {
    findingType: 'notable_discount',
    claim: 'Priced below list.',
    importance: 'LOW',
    confidence: 0.9,
    method: 'deterministic-v1:discount_relation',
    evidenceIds: ['e1', 'e2'],
  });
});
