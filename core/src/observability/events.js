// Structured execution evidence for one Product Intelligence run, shared by
// the CLI, the HTTP boundary (server.js), and (in a later phase) clientapp's
// Product Intelligence diagnostics — one JSON-line event shape regardless of
// caller. Deliberately carries only run/timing/identity/outcome metadata:
// never a credential, never a raw payload, never a Telegram chat id or other
// end-user-identifying field.
import { generateId, nowIso } from '../domain/ids.js';

const OUTCOMES = ['in_progress', 'success', 'failure'];

export function createRunId() {
  return generateId();
}

// stage: a short label for where in the pipeline this event was emitted
// ('acquire' | 'report' | 'error', today) — identify/acquire/normalize/
// persist/analyze/report all happen inside one analyzeAmazonProduct() call,
// so this boundary only observes the pipeline's start and its outcome, not
// every internal step.
export function buildRunEvent({
  runId,
  requestId = null,
  requestSource,
  stage,
  identity = null,
  startedAt,
  finishedAt = null,
  outcome,
  errorClass = null,
  analysisId = null,
  reportId = null,
}) {
  if (!runId) throw new Error('buildRunEvent requires a runId');
  if (!requestSource) throw new Error('buildRunEvent requires a requestSource');
  if (!stage) throw new Error('buildRunEvent requires a stage');
  if (!OUTCOMES.includes(outcome)) throw new Error(`buildRunEvent: invalid outcome "${outcome}"`);

  const durationMs = finishedAt && startedAt ? Date.parse(finishedAt) - Date.parse(startedAt) : null;

  return {
    event: 'pi.run',
    runId,
    requestId,
    requestSource,
    stage,
    identity: identity ? { platform: identity.platform, externalId: identity.externalId, marketplace: identity.marketplace } : null,
    startedAt,
    finishedAt,
    durationMs,
    outcome,
    errorClass,
    analysisId,
    reportId,
  };
}

// Default sink writes to stderr, never stdout — stdout is reserved for
// machine-readable command/response output (CLI --json, HTTP response body)
// and must never be interleaved with log lines.
export function defaultEventSink(line) {
  process.stderr.write(line + '\n');
}

export function emitEvent(eventFields, sink = defaultEventSink) {
  const event = buildRunEvent(eventFields);
  sink(JSON.stringify(event));
  return event;
}
