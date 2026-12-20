import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildRunEvent, createRunId, emitEvent } from '../src/observability/events.js';

test('requires runId, requestSource, stage, and a valid outcome', () => {
  assert.throws(() => buildRunEvent({ requestSource: 'cli', stage: 'acquire', outcome: 'success' }), /requires a runId/);
  assert.throws(() => buildRunEvent({ runId: 'r1', stage: 'acquire', outcome: 'success' }), /requires a requestSource/);
  assert.throws(() => buildRunEvent({ runId: 'r1', requestSource: 'cli', outcome: 'success' }), /requires a stage/);
  assert.throws(
    () => buildRunEvent({ runId: 'r1', requestSource: 'cli', stage: 'acquire', outcome: 'maybe' }),
    /invalid outcome/
  );
});

test('computes durationMs from startedAt/finishedAt, null when not finished', () => {
  const inProgress = buildRunEvent({
    runId: 'r1',
    requestSource: 'cli',
    stage: 'acquire',
    startedAt: '2026-08-19T00:00:00.000Z',
    outcome: 'in_progress',
  });
  assert.equal(inProgress.durationMs, null);

  const finished = buildRunEvent({
    runId: 'r1',
    requestSource: 'cli',
    stage: 'report',
    startedAt: '2026-08-19T00:00:00.000Z',
    finishedAt: '2026-08-19T00:00:01.500Z',
    outcome: 'success',
  });
  assert.equal(finished.durationMs, 1500);
});

test('identity is reduced to platform/externalId/marketplace only — no canonicalUrl or other field leaks through', () => {
  const event = buildRunEvent({
    runId: 'r1',
    requestSource: 'http',
    stage: 'report',
    startedAt: '2026-08-19T00:00:00.000Z',
    outcome: 'success',
    identity: { platform: 'amazon', externalId: 'B0FIXTURE1', canonicalUrl: 'https://amazon.com/dp/B0FIXTURE1', marketplace: 'US', originalInput: 'https://amazon.com/dp/B0FIXTURE1' },
  });
  assert.deepEqual(event.identity, { platform: 'amazon', externalId: 'B0FIXTURE1', marketplace: 'US' });
});

test('event never carries a credential/secret-shaped field, by construction', () => {
  const event = buildRunEvent({
    runId: 'r1',
    requestSource: 'http',
    stage: 'report',
    startedAt: '2026-08-19T00:00:00.000Z',
    outcome: 'success',
  });
  const keys = Object.keys(event);
  for (const forbidden of ['token', 'apiKey', 'apifyToken', 'password', 'secret', 'authorization', 'chatId', 'chat_id']) {
    assert.ok(!keys.includes(forbidden), `event unexpectedly carries a "${forbidden}" field`);
  }
});

test('createRunId produces distinct ids', () => {
  assert.notEqual(createRunId(), createRunId());
});

test('emitEvent writes one JSON line to the given sink and returns the built event', () => {
  const lines = [];
  const event = emitEvent(
    { runId: 'r1', requestSource: 'cli', stage: 'acquire', startedAt: '2026-08-19T00:00:00.000Z', outcome: 'in_progress' },
    (line) => lines.push(line)
  );
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), event);
  assert.equal(event.event, 'pi.run');
});
