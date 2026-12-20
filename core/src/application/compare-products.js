// Competitor Intelligence orchestration: identify -> acquire -> normalize ->
// persist -> analyze EACH of N (>=2) inputs (reusing analyzeAmazonProduct
// unchanged, one call per subject — no new acquisition/analysis code path),
// then a deterministic cross-subject comparison (analysis/comparison-analyzer.js).
//
// Mirrors run-amazon-report.js's shape/error contract: never throws, every
// outcome is a returned { ok, ... } value. A single subject's acquisition
// failure (e.g. NO_REUSABLE_CAPTURE for one competitor ASIN with no cached
// data) does not fail the whole comparison — it is recorded in
// subjectErrors and the comparison proceeds with whatever subjects
// succeeded, as long as at least 2 remain. This is the honest "partial
// evidence" behavior the comparison itself also needs at the dimension
// level.
import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { parseAmazonInput } from '../connectors/amazon/amazon-input.js';
import { createAmazonConnector } from '../connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../connectors/amazon/fixture-source.js';
import { createApifyAmazonSource } from '../connectors/amazon/apify-source.js';
import { analyzeAmazonProduct } from './analyze-product.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { compareListings } from '../analysis/comparison-analyzer.js';
import { createComparisonResult } from '../domain/comparison-result.js';
import { nowIso } from '../domain/ids.js';
import { createRunId, emitEvent } from '../observability/events.js';

const MIN_SUBJECTS = 2;

export async function compareAmazonProducts({
  inputs,
  maxReviews = undefined,
  fixturePaths = null, // null, or an array parallel to inputs (per-subject fixture override)
  allowNewRun = false,
  requestId = null,
  requestSource,
  dbPath = undefined,
  apifyToken = process.env.APIFY_TOKEN ?? null,
  intelligenceProvider = undefined,
  eventSink = undefined,
}) {
  if (!requestSource) {
    throw new Error('compareAmazonProducts requires a requestSource (e.g. "cli", "http")');
  }
  if (!Array.isArray(inputs) || inputs.length < MIN_SUBJECTS) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: `compareAmazonProducts requires at least ${MIN_SUBJECTS} inputs` },
    };
  }

  const runId = createRunId();
  const startedAt = nowIso();
  emitEvent({ runId, requestId, requestSource, stage: 'compare', startedAt, outcome: 'in_progress' }, eventSink);

  const db = initDb(dbPath);
  const repo = createRepository(db);

  try {
    const { tenant, store, channelAccount } = bootstrapDefaultContext(db, repo);

    const subjectResults = [];
    // Match persistence identity (channel account + ASIN), before any
    // acquisition or write. URL/bare-ASIN aliases must not create history.
    const seenAsins = new Set();
    const subjectErrors = [];

    for (let i = 0; i < inputs.length; i += 1) {
      const input = inputs[i];
      const fixturePath = Array.isArray(fixturePaths) ? (fixturePaths[i] ?? null) : fixturePaths;

      try {
        const { asin } = parseAmazonInput(input);
        if (seenAsins.has(asin)) {
          subjectErrors.push({ input, code: 'DUPLICATE_SUBJECT',
            message: 'this input identifies the same listing as an earlier comparison subject' });
          continue;
        }
        seenAsins.add(asin);
        const source = fixturePath
          ? createFixtureAmazonSource(fixturePath)
          : createApifyAmazonSource({ token: apifyToken, ...(maxReviews !== undefined ? { maxReviews } : {}) });
        const connector = createAmazonConnector({ source });
        const result = await analyzeAmazonProduct({
          input,
          connector,
          repo,
          tenantId: tenant.id,
          storeId: store.id,
          channelAccountId: channelAccount.id,
          acquireOptions: { allowNewRun },
          ...(intelligenceProvider ? { intelligenceProvider } : {}),
        });
        subjectResults.push(result);
      } catch (err) {
        subjectErrors.push({ input, code: err.code ?? 'ERROR', message: err.message });
      }
    }

    if (subjectResults.length < MIN_SUBJECTS) {
      const finishedAt = nowIso();
      emitEvent(
        { runId, requestId, requestSource, stage: 'error', startedAt, finishedAt, outcome: 'failure', errorClass: 'INSUFFICIENT_SUBJECTS' },
        eventSink
      );
      return {
        ok: false,
        runId,
        error: {
          code: 'INSUFFICIENT_SUBJECTS',
          message: `only ${subjectResults.length} of ${inputs.length} subject(s) were successfully analyzed; at least ${MIN_SUBJECTS} are required for a comparison`,
        },
        subjectErrors,
      };
    }

    const subjects = subjectResults.map((r) => ({
      id: r.listing.id,
      label: r.listing.title ?? r.listing.external_id,
      metrics: r.metrics,
    }));
    const { dimensions } = compareListings({ subjects });
    const comparison = createComparisonResult({
      subjects: subjects.map((s) => ({ id: s.id, label: s.label })),
      dimensions,
    });

    const finishedAt = nowIso();
    emitEvent(
      { runId, requestId, requestSource, stage: 'compare', startedAt, finishedAt, outcome: 'success', comparisonId: comparison.id },
      eventSink
    );

    return {
      ok: true,
      runId,
      comparison,
      subjects: subjectResults.map((r) => ({ listing: r.listing, reportModel: r.reportModel })),
      subjectErrors, // non-empty when fewer subjects succeeded than were requested
    };
  } catch (err) {
    const finishedAt = nowIso();
    emitEvent(
      { runId, requestId, requestSource, stage: 'error', startedAt, finishedAt, outcome: 'failure', errorClass: err.code ?? err.name ?? 'ERROR' },
      eventSink
    );
    return { ok: false, runId, error: { code: err.code ?? 'ERROR', message: err.message } };
  } finally {
    db.close();
  }
}
