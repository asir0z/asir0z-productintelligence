import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCapabilities } from '../../src/application/capability-resolver.js';
import { planAcquisition } from '../../src/application/acquisition-planner.js';

test('CUSTOMER_SATISFACTION requires subject only', () => {
  const result = resolveCapabilities(['CUSTOMER_SATISFACTION']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, false);
  assert.equal(result.historyRequired, false);
});

test('VOICE_OF_CUSTOMER requires subject only', () => {
  const result = resolveCapabilities(['VOICE_OF_CUSTOMER']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, false);
});

test('PRICE_INTELLIGENCE requires subject only', () => {
  const result = resolveCapabilities(['PRICE_INTELLIGENCE']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, false);
});

test('RATING_INTELLIGENCE requires subject only', () => {
  const result = resolveCapabilities(['RATING_INTELLIGENCE']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, false);
});

test('TRAJECTORY sets historyRequired', () => {
  const result = resolveCapabilities(['TRAJECTORY']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.historyRequired, true);
  assert.equal(result.competitorsRequired, false);
});

test('COMPETITIVE_INTELLIGENCE requires competitors', () => {
  const result = resolveCapabilities(['COMPETITIVE_INTELLIGENCE']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, true);
});

test('FULL_PRODUCT_INTELLIGENCE covers full scope', () => {
  const result = resolveCapabilities(['FULL_PRODUCT_INTELLIGENCE']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, true);
  assert.equal(result.historyRequired, true);
  assert.equal(result.modelRequirement, 'OPTIONAL');
});

test('DECISION_INTELLIGENCE implies optional model, no competitors required', () => {
  const result = resolveCapabilities(['DECISION_INTELLIGENCE']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, false);
  assert.equal(result.modelRequirement, 'OPTIONAL');
});

test('CUSTOMER_SATISFACTION + VOICE_OF_CUSTOMER share subject', () => {
  const result = resolveCapabilities(['CUSTOMER_SATISFACTION', 'VOICE_OF_CUSTOMER']);
  assert.equal(result.subjectRequired, true);
  assert.equal(result.competitorsRequired, false);
  assert.equal(result.resolvedCapabilities.length, 2);
});

test('Capability order does not change resolution', () => {
  const r1 = resolveCapabilities(['CUSTOMER_SATISFACTION', 'COMPETITIVE_INTELLIGENCE']);
  const r2 = resolveCapabilities(['COMPETITIVE_INTELLIGENCE', 'CUSTOMER_SATISFACTION']);
  assert.deepEqual(r1.resolvedCapabilities, r2.resolvedCapabilities);
  assert.equal(r1.competitorsRequired, r2.competitorsRequired);
});

test('Duplicate capabilities are deduplicated', () => {
  const result = resolveCapabilities(['VOICE_OF_CUSTOMER', 'VOICE_OF_CUSTOMER']);
  assert.equal(result.resolvedCapabilities.length, 1);
});

test('AUTO derives scope from capabilities: drops competitor for VOC', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'AUTO',
    capabilities: ['VOICE_OF_CUSTOMER'],
    repo,
    channelAccountId: 'acc_1',
  });
  
  assert.equal(plan.competitors[0].reason, 'OUT_OF_SCOPE');
  assert.equal(plan.competitors[0].acquisitionNeeded, false);
});

test('AUTO derives scope from capabilities: keeps competitor for COMPETITIVE_INTELLIGENCE', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'AUTO',
    capabilities: ['COMPETITIVE_INTELLIGENCE'],
    repo,
    channelAccountId: 'acc_1',
  });
  
  assert.equal(plan.competitors[0].reason, 'MISSING_EVIDENCE');
  assert.equal(plan.competitors[0].acquisitionNeeded, true);
});

test('FOCUSED scope keeps competitor if capability strictly requires it', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'FOCUSED',
    capabilities: ['COMPETITIVE_INTELLIGENCE'],
    repo,
    channelAccountId: 'acc_1',
  });
  
  assert.equal(plan.competitors[0].reason, 'MISSING_EVIDENCE');
  assert.equal(plan.competitors[0].acquisitionNeeded, true);
});

test('FULL execution scope overrides capability competitor omission', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'FULL',
    capabilities: ['CUSTOMER_SATISFACTION'],
    repo,
    channelAccountId: 'acc_1',
  });
  
  assert.equal(plan.competitors[0].reason, 'MISSING_EVIDENCE');
  assert.equal(plan.competitors[0].acquisitionNeeded, true);
});

test('Legacy empty capabilities falls back to FULL_PRODUCT_INTELLIGENCE defaults', () => {
  const result = resolveCapabilities();
  assert.equal(result.resolvedCapabilities[0], 'FULL_PRODUCT_INTELLIGENCE');
});

test('Competitive capability without competitor throws explicit requirement error', () => {
  const repo = { getListingByExternalId: () => null };
  assert.throws(() => {
    planAcquisition({
      subjectInput: 'B0SUBJECT',
      competitorInputs: [],
      executionScope: 'AUTO',
      capabilities: ['COMPETITIVE_INTELLIGENCE'],
      repo,
      channelAccountId: 'acc_1',
    });
  }, /Capability logically requires competitor evidence, but no valid distinct competitors were supplied/);
});
