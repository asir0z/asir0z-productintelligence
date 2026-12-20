import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAcquisition } from '../../src/application/acquisition-planner.js';

test('FOCUSED execution scope drops competitors entirely', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'FOCUSED',
    freshnessPolicy: 'REUSE',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.subject.acquisitionNeeded, true);
  assert.equal(plan.subject.reason, 'MISSING_EVIDENCE');
  assert.equal(plan.competitors.length, 1);
  assert.equal(plan.competitors[0].acquisitionNeeded, false);
  assert.equal(plan.competitors[0].reason, 'OUT_OF_SCOPE');
  assert.equal(plan.providerCallsExpected, 1);
});

test('AUTO / FULL execution scope includes competitors if requested', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'AUTO',
    freshnessPolicy: 'REUSE',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.subject.acquisitionNeeded, true);
  assert.equal(plan.competitors[0].acquisitionNeeded, true);
  assert.equal(plan.providerCallsExpected, 2);
});

test('FULL + all fresh cache = zero provider acquisitions', () => {
  const repo = {
    getListingByExternalId: ({ externalId }) => {
      if (externalId === 'B0SUBJECT1') return { id: 'l_1' };
      if (externalId === 'B0COMPETIR') return { id: 'l_2' };
      return null;
    },
  };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETIR'],
    executionScope: 'FULL',
    freshnessPolicy: 'REUSE',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.subject.acquisitionNeeded, false);
  assert.equal(plan.subject.reason, 'CACHE_REUSED');
  assert.equal(plan.competitors[0].acquisitionNeeded, false);
  assert.equal(plan.competitors[0].reason, 'CACHE_REUSED');
  assert.equal(plan.providerCallsExpected, 0);
});

test('FULL + subject cached + one competitor missing = only missing competitor acquired', () => {
  const repo = {
    getListingByExternalId: ({ externalId }) => {
      if (externalId === 'B0SUBJECT1') return { id: 'l_1' };
      if (externalId === 'B0COMPETI1') return { id: 'l_2' };
      return null;
    },
  };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETI1', 'B0COMPETI2'],
    executionScope: 'FULL',
    freshnessPolicy: 'REUSE',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.subject.acquisitionNeeded, false);
  assert.equal(plan.competitors[0].acquisitionNeeded, false);
  assert.equal(plan.competitors[1].acquisitionNeeded, true);
  assert.equal(plan.competitors[1].reason, 'MISSING_EVIDENCE');
  assert.equal(plan.providerCallsExpected, 1);
});

test('FORCE freshness policy bypasses reuse', () => {
  const repo = {
    getListingByExternalId: () => ({ id: 'l_1' }),
  };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETI1'],
    executionScope: 'FULL',
    freshnessPolicy: 'FORCE',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.subject.acquisitionNeeded, true);
  assert.equal(plan.subject.reason, 'FORCED_REFRESH');
  assert.equal(plan.subject.acquireOptions.preferExisting, false);
  assert.equal(plan.competitors[0].acquisitionNeeded, true);
  assert.equal(plan.competitors[0].reason, 'FORCED_REFRESH');
  assert.equal(plan.providerCallsExpected, 2);
});

test('REFRESH freshness policy requests fresh data but permits provider cache', () => {
  const repo = {
    getListingByExternalId: () => ({ id: 'l_1' }),
  };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: [],
    executionScope: 'FULL',
    freshnessPolicy: 'REFRESH',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.subject.acquisitionNeeded, true);
  assert.equal(plan.subject.reason, 'REFRESH_REQUESTED');
  assert.equal(plan.subject.acquireOptions.preferExisting, true); // Apify might reuse its own run
});

test('Duplicate competitor does not cause duplicate paid acquisition', () => {
  const repo = { getListingByExternalId: () => null };
  const plan = planAcquisition({
    subjectInput: 'B0SUBJECT1',
    competitorInputs: ['B0COMPETI1', 'B0COMPETI1'],
    executionScope: 'FULL',
    freshnessPolicy: 'REUSE',
    repo,
    channelAccountId: 'acc_1',
  });

  assert.equal(plan.competitors[0].acquisitionNeeded, true);
  assert.equal(plan.competitors[1].acquisitionNeeded, false);
  assert.equal(plan.competitors[1].reason, 'DUPLICATE_SUBJECT');
  assert.equal(plan.providerCallsExpected, 2); // Subject + Competitor1 (one distinct)
});

