// THE core execution interface (Production Integration phase, item 1).
//
// Everything above this function — HTTP routing (server.js), CLI argv
// parsing (cli.js), Telegram/Web field-name normalization
// (request-normalizer.js) — is a thin adapter. Everything below it
// (identify -> acquire -> normalize -> persist -> analyze -> report) is
// analyze-product.js, unchanged. n8n (or any orchestrator) is meant to call
// this boundary once per request instead of reconstructing Amazon domain
// logic node-by-node.
//
// Never throws — every outcome (success or failure) is a returned
// { ok, ... } value, so callers (an HTTP handler, a CLI command) don't need
// their own try/catch around business errors; only truly unexpected
// programmer errors would still throw.
import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { createAmazonConnector } from '../connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../connectors/amazon/fixture-source.js';
import { createApifyAmazonSource } from '../connectors/amazon/apify-source.js';
import { analyzeAmazonProduct } from './analyze-product.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { nowIso } from '../domain/ids.js';
import { createRunId, emitEvent } from '../observability/events.js';

export async function runAmazonReport({
  input,
  maxReviews = undefined,
  fixturePath = null,
  allowNewRun = false,
  requestId = null,
  requestSource,
  dbPath = undefined, // undefined -> initDb() default path
  apifyToken = process.env.APIFY_TOKEN ?? null,
  intelligenceProvider = undefined,
  eventSink = undefined, // injectable for tests; defaults to stderr (see events.js)
}) {
  if (!requestSource) {
    throw new Error('runAmazonReport requires a requestSource (e.g. "cli", "http")');
  }

  const runId = createRunId();
  const startedAt = nowIso();
  emitEvent({ runId, requestId, requestSource, stage: 'acquire', startedAt, outcome: 'in_progress' }, eventSink);

  const db = initDb(dbPath);
  const repo = createRepository(db);

  try {
    const { tenant, store, channelAccount } = bootstrapDefaultContext(db, repo);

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

    const finishedAt = nowIso();
    emitEvent(
      {
        runId,
        requestId,
        requestSource,
        stage: 'report',
        identity: result.reportModel.identity,
        startedAt,
        finishedAt,
        outcome: 'success',
        analysisId: result.analysis.id,
        reportId: result.report.id,
      },
      eventSink
    );

    return {
      ok: true,
      runId,
      report: result.reportModel,
      listing: result.listing,
      metricHistory: result.metricHistory,
      ratingTrajectory: result.ratingTrajectory,
      satisfactionDrivers: result.satisfactionDrivers,
      metricAnomalies: result.metricAnomalies,
      rawPayload: JSON.parse(result.snapshot.raw_payload),
      analysisId: result.analysis.id,
      reportId: result.report.id,
    };
  } catch (err) {
    const finishedAt = nowIso();
    emitEvent(
      {
        runId,
        requestId,
        requestSource,
        stage: 'error',
        startedAt,
        finishedAt,
        outcome: 'failure',
        errorClass: err.code ?? err.name ?? 'ERROR',
      },
      eventSink
    );
    // STALE_CAPTURE carries its freshness facts (run id/age/TTL, no
    // secrets) so callers can explain why no report was produced. A
    // NO_REUSABLE_CAPTURE refused by the new-run budget (O1 G4) carries its
    // details.reason the same way.
    const explained =
      err.code === 'STALE_CAPTURE' || (err.code === 'NO_REUSABLE_CAPTURE' && typeof err.details?.reason === 'string');
    const details = explained && err.details ? { details: err.details } : {};
    return { ok: false, runId, error: { code: err.code ?? 'ERROR', message: err.message, ...details } };
  } finally {
    db.close();
  }
}
