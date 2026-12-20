#!/usr/bin/env node
// Localhost-only HTTP execution boundary around runAmazonReport() — the
// production interface n8n is meant to call instead of reconstructing
// Amazon acquisition/normalization/analysis logic node-by-node (Production
// Integration phase, item 1). See
// docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md for why
// HTTP was chosen over a CLI/Execute-Command node, and for exactly how far
// this has (and has NOT) been deployed — this file is new code on this
// branch; it is not wired into the live n8n workflow this phase.
//
// Binds 127.0.0.1 by default — NEVER 0.0.0.0. This is not a publicly
// reachable endpoint: in production it is meant to run on the same docker
// network as n8n/Gotenberg (see docker-compose.yml's `pi-core` service),
// reachable only by service name inside that network, exactly like
// Gotenberg is today (no host port published either).
//
// Zero npm dependencies — node:http only, matching the rest of core/.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runAmazonReport } from './application/run-amazon-report.js';
import { runProductIntelligence } from './application/run-product-intelligence.js';
import { resolveCaptureTtlHours, CAPTURE_TTL_ENV } from './connectors/amazon/capture-freshness.js';
import { resolveNewRunBudget, NEW_RUN_BUDGET_ENV } from './connectors/amazon/new-run-budget.js';
import {
  normalizeAmazonReportRequest,
  normalizeAmazonCompareRequest,
  normalizeAmazonDecisionRequest,
} from './application/request-normalizer.js';
import { compareProductHistory } from './application/compare-product-history.js';
import { compareAmazonProducts } from './application/compare-products.js';
import { decideAmazonProduct } from './application/decide-product.js';
import { readSavedReport } from './application/read-saved-report.js';
import { getReadiness, initDb, openReadOnlyDb } from './persistence/db.js';
import { createRepository } from './persistence/repository.js';
import { buildReportSections, renderReportText, renderReportHtml, exportFilename, ReportBundleError } from './rendering/report-export.js';
import { buildDeliverySummary } from './domain/delivery-summary.js';
import { localizeHistoryResponse, localizeDecisionResponse, localizeCompareResponse } from './rendering/live-i18n.js';
import { createProductIntelligenceRuntime } from './application/runtime.js';

// The export endpoint receives a whole /v1/amazon/history bundle back (it
// re-formats what the caller already has — it never re-runs analysis), so it
// tolerates a larger body than the tiny request bodies every other route sees.
const MAX_EXPORT_BODY_BYTES = 8_000_000;

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8890;
const MAX_BODY_BYTES = 1_000_000; // 1MB — this endpoint only ever receives a small JSON request

// Development-only fixture selector (Lagrange local UI). A caller may pass
// `fixtureKey` (one of the keys below) instead of relying on the process-wide
// PI_CORE_TEST_FIXTURE env var, so a browser client can drive different
// canned captures per request without needing an APIFY_TOKEN. Bounded to a
// fixed, source-controlled allowlist — never an arbitrary filesystem path —
// so this can never become a "read any file" endpoint. Same
// createFixtureAmazonSource() path real tests already exercise; no new
// acquisition behavior.
const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'amazon');
const FIXTURE_REGISTRY = {
  capture_1: { file: 'raw-product.json', label: 'Capture 1 (first observation)' },
  capture_2: { file: 'raw-product-changed.json', label: 'Capture 2 (price/rating moved)' },
  capture_3: { file: 'raw-product-second-capture.json', label: 'Capture 3 (price/rating moved again)' },
  sparse: { file: 'raw-product-sparse.json', label: 'Sparse (deliberately minimal payload)' },
  // Distinct ASIN/product from capture_1..3 (which are temporal snapshots of
  // ONE listing) — exists specifically so the Competitor/Decision
  // Intelligence demo path has a genuinely different product to compare
  // against. See raw-product-competitor.json's _fixture_note.
  competitor_mug: { file: 'raw-product-competitor.json', label: 'Competitor (distinct product, for comparison demos)' },
};

function resolveFixtureKey(fixtureKey) {
  if (fixtureKey === undefined || fixtureKey === null) return { ok: true, path: null };
  if (typeof fixtureKey !== 'string' || !FIXTURE_REGISTRY[fixtureKey]) {
    return { ok: false, knownKeys: Object.keys(FIXTURE_REGISTRY) };
  }
  return { ok: true, path: path.join(FIXTURE_DIR, FIXTURE_REGISTRY[fixtureKey].file) };
}

function listFixtures() {
  return Object.entries(FIXTURE_REGISTRY).map(([key, meta]) => {
    let asin = null;
    let title = null;
    try {
      const raw = JSON.parse(readFileSync(path.join(FIXTURE_DIR, meta.file), 'utf8'));
      asin = raw.asin ?? null;
      title = raw.title ?? null;
    } catch {
      // Missing/unreadable fixture file — report the key without asin/title
      // rather than failing the whole listing.
    }
    return { key, label: meta.label, asin, title };
  });
}

const ERROR_STATUS = {
  INVALID_INPUT: 400,
  UNSUPPORTED_MARKETPLACE: 400,
  RATE_LIMITED: 429,
  AUTH_REQUIRED: 502,
  ACQUISITION_FAILED: 502,
  PAYLOAD_INVALID: 502,
  PARTIAL_DATA: 502,
  // Expected "no data yet" for the zero-spend real-product path — the request
  // was well-formed and understood, there is just nothing cached/reusable to
  // analyze without a new billable acquisition. 422, not 5xx: the client
  // renders an honest empty state, not a failure.
  NO_REUSABLE_CAPTURE: 422,
  // Same honest-empty-state contract as NO_REUSABLE_CAPTURE: the request was
  // well-formed, there simply aren't enough successfully-analyzed subjects
  // to build a comparison. subjectErrors on the response body carries why.
  INSUFFICIENT_SUBJECTS: 422,
  // A reusable capture exists but is older than the capture TTL and a new run
  // is not authorized: an honest "only stale data available" outcome, not a
  // server failure. error.details carries the run's age and the TTL.
  STALE_CAPTURE: 422,
};



function statusForError(code) {
  return ERROR_STATUS[code] ?? 500;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('request body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function handleReportRequest(req, res, options) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: { code: 'INVALID_REQUEST', message: err.message } });
    return;
  }

  let normalized;
  try {
    normalized = normalizeAmazonReportRequest(body);
  } catch (err) {
    sendJson(res, 400, { error: { code: err.code ?? 'INVALID_INPUT', message: err.message } });
    return;
  }

  const fixtureResolution = resolveFixtureKey(body.fixtureKey);
  if (!fixtureResolution.ok) {
    sendJson(res, 400, {
      error: {
        code: 'INVALID_INPUT',
        message: `unknown fixtureKey "${body.fixtureKey}"`,
        knownFixtureKeys: fixtureResolution.knownKeys,
      },
    });
    return;
  }

  const result = await runAmazonReport({
    input: normalized.input,
    maxReviews: normalized.maxReviews,
    fixturePath: fixtureResolution.path ?? options.fixturePath ?? null,
    allowNewRun: options.allowNewRun ?? false,
    requestId: normalized.requestId,
    requestSource: 'http',
    dbPath: options.dbPath,
    apifyToken: options.apifyToken,
    eventSink: options.eventSink,
    intelligenceProvider: options.intelligenceProvider,
  });

  if (!result.ok) {
    sendJson(res, statusForError(result.error.code), { error: result.error, runId: result.runId });
    return;
  }

  // Spreads the raw acquired payload at top level (title/brand/asin/price/
  // stars/reviewsCount/starsBreakdown/aiReviewsSummary/features/...) so a
  // caller built around the legacy Apify dataset-item shape (e.g. the
  // existing "Prepare AI Input" n8n Code node) keeps working unchanged;
  // piMeta/metrics/findings/warnings/reportModel are additive.
  // deliverySummary is the Core-owned delivery block (identity, title,
  // finding counts, grounded recommended actions) that n8n's Finalize PDF
  // and Telegram caption pass through instead of re-deriving it.
  sendJson(res, 200, {
    ...result.rawPayload,
    piMeta: {
      runId: result.runId,
      requestId: normalized.requestId,
      analysisId: result.analysisId,
      reportId: result.reportId,
      identity: result.report.identity,
      generatedAt: result.report.generatedAt,
      intelligenceMode: result.report.sourceMetadata.intelligenceMode,
    },
    metrics: result.report.metrics,
    findings: result.report.findings,
    warnings: result.report.sourceMetadata.warnings,
    reportModel: result.report,
    deliverySummary: buildDeliverySummary(result.report),
    // Cross-analysis derived state, additive and recomputed on demand (never
    // persisted), so one /report call carries everything the exporter renders
    // — the n8n Render Report node forwards these as-is. Each is null until
    // the listing has >= 2 analyses. After the raw payload spread, so a source
    // field of the same name can never shadow them.
    metricHistory: result.metricHistory,
    ratingTrajectory: result.ratingTrajectory,
    satisfactionDrivers: result.satisfactionDrivers,
    metricAnomalies: result.metricAnomalies,
  });
}

// POST /v1/amazon/history — run a report (persisting a fresh analysis), then
// return that report plus `history`: a deterministic diff against the previous
// persisted analysis of the same listing. `history.baseline` is null on the
// first ever run for a listing (200, not an error). Additive to
// /v1/amazon/report, which is unchanged.
async function handleHistoryRequest(req, res, options) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: { code: 'INVALID_REQUEST', message: err.message } });
    return;
  }

  let normalized;
  try {
    normalized = normalizeAmazonReportRequest(body);
  } catch (err) {
    sendJson(res, 400, { error: { code: err.code ?? 'INVALID_INPUT', message: err.message } });
    return;
  }

  const fixtureResolution = resolveFixtureKey(body.fixtureKey);
  if (!fixtureResolution.ok) {
    sendJson(res, 400, {
      error: {
        code: 'INVALID_INPUT',
        message: `unknown fixtureKey "${body.fixtureKey}"`,
        knownFixtureKeys: fixtureResolution.knownKeys,
      },
    });
    return;
  }

  const result = await runAmazonReport({
    input: normalized.input,
    maxReviews: normalized.maxReviews,
    fixturePath: fixtureResolution.path ?? options.fixturePath ?? null,
    allowNewRun: false, // O1 G1: reuse-only route; only POST /v1/amazon/report may start a new run
    requestId: normalized.requestId,
    requestSource: 'http',
    dbPath: options.dbPath,
    apifyToken: options.apifyToken,
    eventSink: options.eventSink,
    intelligenceProvider: options.intelligenceProvider,
  });

  if (!result.ok) {
    sendJson(res, statusForError(result.error.code), { error: result.error, runId: result.runId });
    return;
  }

  const history = compareProductHistory({ listingId: result.listing.id, dbPath: options.dbPath });

  const locale = body.locale === 'tr' ? 'tr' : 'en';
  sendJson(
    res,
    200,
    localizeHistoryResponse(
      {
        piMeta: {
          runId: result.runId,
          requestId: normalized.requestId,
          analysisId: result.analysisId,
          reportId: result.reportId,
          identity: result.report.identity,
          generatedAt: result.report.generatedAt,
          intelligenceMode: result.report.sourceMetadata.intelligenceMode,
        },
        reportModel: result.report,
        history,
        // Whole-trajectory per-metric series across ALL of this listing's
        // persisted analyses (metric-history-v1) — already computed by
        // analyzeAmazonProduct/runAmazonReport, just not previously serialized
        // onto this response. null until the listing has >= 2 analyses. This is
        // the same data the `history-amazon` CLI command prints; additive field,
        // does not change any existing consumer's shape.
        metricHistory: result.metricHistory,
        // Deterministic "getting better or worse for buyers?" verdict over that
        // same trajectory (rating-trajectory-v1), plus which star buckets moved
        // to produce it (satisfaction-drivers-v1). Additive; null until the
        // listing has >= 2 analyses carrying the inputs each needs.
        ratingTrajectory: result.ratingTrajectory,
        satisfactionDrivers: result.satisfactionDrivers,
        // metric-anomalies-v1 over the same analyses (additive; null until
        // >= 2 analyses). The same field the saved-report read returns.
        metricAnomalies: result.metricAnomalies,
      },
      locale
    )
  );
}

// POST /v1/amazon/compare — Competitor Intelligence. Body: { inputs: [asin/
// url, ...] (>=2), fixtureKeys? (array, parallel to inputs, dev/test only) }.
// Runs a full report for each input (persisting each analysis exactly like
// /v1/amazon/report does) then a deterministic cross-subject comparison.
async function handleCompareRequest(req, res, options) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: { code: 'INVALID_REQUEST', message: err.message } });
    return;
  }

  let normalized;
  try {
    normalized = normalizeAmazonCompareRequest(body);
  } catch (err) {
    sendJson(res, 400, { error: { code: err.code ?? 'INVALID_INPUT', message: err.message } });
    return;
  }

  let fixturePaths = null;
  if (Array.isArray(body.fixtureKeys)) {
    fixturePaths = [];
    for (const key of body.fixtureKeys) {
      const resolution = resolveFixtureKey(key);
      if (!resolution.ok) {
        sendJson(res, 400, {
          error: { code: 'INVALID_INPUT', message: `unknown fixtureKey "${key}"`, knownFixtureKeys: resolution.knownKeys },
        });
        return;
      }
      fixturePaths.push(resolution.path);
    }
  }

  const result = await compareAmazonProducts({
    inputs: normalized.inputs,
    maxReviews: normalized.maxReviews,
    fixturePaths: fixturePaths ?? options.fixturePath ?? null,
    allowNewRun: false, // O1 G1: reuse-only route; only POST /v1/amazon/report may start a new run
    requestId: normalized.requestId,
    requestSource: 'http',
    dbPath: options.dbPath,
    apifyToken: options.apifyToken,
    eventSink: options.eventSink,
  });

  if (!result.ok) {
    sendJson(res, statusForError(result.error.code), { error: result.error, runId: result.runId, subjectErrors: result.subjectErrors ?? [] });
    return;
  }

  const locale = body.locale === 'tr' ? 'tr' : 'en';
  sendJson(
    res,
    200,
    localizeCompareResponse(
      {
        runId: result.runId,
        requestId: normalized.requestId,
        comparison: result.comparison,
        subjects: result.subjects,
        subjectErrors: result.subjectErrors,
      },
      locale
    )
  );
}

// POST /v1/amazon/decision — Decision Intelligence. Body: { input,
// competitorInputs?: [...], fixtureKey?, competitorFixtureKeys?: [...] }.
// Converges the subject's own Product+Temporal+VoC analysis with an optional
// Competitor comparison into synthesizeDecisions()'s structured output.
async function handleDecisionRequest(req, res, options) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: { code: 'INVALID_REQUEST', message: err.message } });
    return;
  }

  let normalized;
  try {
    normalized = normalizeAmazonDecisionRequest(body);
  } catch (err) {
    sendJson(res, 400, { error: { code: err.code ?? 'INVALID_INPUT', message: err.message } });
    return;
  }

  const fixtureResolution = resolveFixtureKey(body.fixtureKey);
  if (!fixtureResolution.ok) {
    sendJson(res, 400, {
      error: { code: 'INVALID_INPUT', message: `unknown fixtureKey "${body.fixtureKey}"`, knownFixtureKeys: fixtureResolution.knownKeys },
    });
    return;
  }

  let competitorFixturePaths = null;
  if (Array.isArray(body.competitorFixtureKeys)) {
    competitorFixturePaths = [];
    for (const key of body.competitorFixtureKeys) {
      const resolution = resolveFixtureKey(key);
      if (!resolution.ok) {
        sendJson(res, 400, {
          error: { code: 'INVALID_INPUT', message: `unknown fixtureKey "${key}"`, knownFixtureKeys: resolution.knownKeys },
        });
        return;
      }
      competitorFixturePaths.push(resolution.path);
    }
  }

  const result = await decideAmazonProduct({
    input: normalized.input,
    competitorInputs: normalized.competitorInputs,
    maxReviews: normalized.maxReviews,
    fixturePath: fixtureResolution.path ?? options.fixturePath ?? null,
    competitorFixturePaths: competitorFixturePaths ?? options.fixturePath ?? null,
    allowNewRun: false, // O1 G1: reuse-only route; only POST /v1/amazon/report may start a new run
    requestId: normalized.requestId,
    requestSource: 'http',
    dbPath: options.dbPath,
    apifyToken: options.apifyToken,
    eventSink: options.eventSink,
  });

  if (!result.ok) {
    sendJson(res, statusForError(result.error.code), { error: result.error, runId: result.runId });
    return;
  }

  const locale = body.locale === 'tr' ? 'tr' : 'en';
  sendJson(
    res,
    200,
    localizeDecisionResponse(
      {
        runId: result.runId,
        requestId: normalized.requestId,
        decision: result.decision,
        subjectReport: result.subjectReport,
        comparison: result.comparison,
        competitorErrors: result.competitorErrors,
        evidence: result.evidence,
      },
      locale
    )
  );
}

// POST /v1/amazon/export — pure formatting. The body is a /v1/amazon/history
// response bundle plus { format: 'txt'|'html', locale? }. Returns the
// rendered artifact as an attachment. No analysis, no storage, no
// acquisition — and nothing internal (db/fixture paths, tokens, ids, hosts)
// is ever placed in the output (see report-export.js).
async function handleExportRequest(req, res) {
  let body;
  try {
    body = await readJsonBody(req, MAX_EXPORT_BODY_BYTES);
  } catch (err) {
    sendJson(res, 400, { error: { code: 'INVALID_REQUEST', message: err.message } });
    return;
  }

  const format = body.format === 'html' ? 'html' : body.format === 'txt' ? 'txt' : null;
  if (!format) {
    sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: "format must be 'txt' or 'html'" } });
    return;
  }
  const bundle = body.report ?? body.bundle ?? body;
  if (!bundle || typeof bundle !== 'object' || !bundle.reportModel) {
    sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: 'a report bundle with a reportModel is required' } });
    return;
  }

  let built;
  try {
    built = buildReportSections(bundle, { locale: body.locale === 'tr' ? 'tr' : 'en' });
  } catch (err) {
    // Only the exporter's own controlled messages are returned; any other
    // failure (e.g. a TypeError from a malformed bundle) gets a generic one.
    const message = err instanceof ReportBundleError ? err.message : 'the report bundle could not be rendered';
    sendJson(res, 400, { error: { code: 'INVALID_INPUT', message } });
    return;
  }

  const isHtml = format === 'html';
  const payload = isHtml ? renderReportHtml(built) : renderReportText(built);
  const filename = exportFilename(bundle, isHtml ? 'html' : 'txt');
  res.writeHead(200, {
    'Content-Type': isHtml ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
  res.end(payload);
}

// GET /v1/amazon/listings — every distinct product ever analyzed in this
// deployment, newest-first by last capture. Read-only, no acquisition, no
// analysis re-run — just what's already in the listings table. Powers a
// "recently analyzed" list so a returning user can find a product again
// without having to remember/retype its exact URL or ASIN, closing the
// gap where the only way back to a past analysis was pasting the exact
// same input again (found via a rendered-browser product-workflow audit —
// there was no list view at all, at either the UI or the API layer).
//
// Each listing carries dataSource ('fixture' | 'real' | 'unknown') so the
// UI can be honest about which entries have a reusable REAL capture
// behind them versus which were only ever seen through the zero-cost demo
// path — clicking a fixture-sourced entry through the real (cache-only)
// flow will correctly come back NO_REUSABLE_CAPTURE, and the list should
// make that expectation clear before the click, not hide the distinction.
function handleRecentListingsRequest(req, res, options) {
  let db;
  try {
    db = openReadOnlyDb(options.dbPath);
    const repo = createRepository(db);
    const rows = repo.getRecentListings({ limit: 20 });
    sendJson(res, 200, {
      listings: rows.map((row) => ({
        listingId: row.id,
        reportId: repo.getReportsByListing(row.id)[0]?.id ?? null,
        asin: row.external_id,
        platform: row.platform,
        title: row.title,
        canonicalUrl: row.canonical_url,
        firstCapturedAt: row.first_captured_at,
        lastCapturedAt: row.last_captured_at,
        dataSource: row.dataSource,
      })),
    });
  } catch (err) {
    sendJson(res, 503, {
      error: { code: 'DATABASE_UNAVAILABLE', message: 'Saved database or required schema is unavailable.' },
    });
  } finally {
    db?.close();
  }
}

// POST /v1/amazon/evidence — { id }. The missing link in the evidence
// chain a business-user product-workflow audit found: every claim already
// cites evidence ids one click behind "show details", but an id was a
// dead end — nothing in the UI or API could resolve it back to what was
// actually observed. CLAIM -> WHY? -> EVIDENCE -> SOURCE/OBSERVATION ->
// CONFIDENCE/LIMITATION previously stopped at EVIDENCE (an opaque
// string); this closes the last hop.
//
// Read-only, no acquisition. Returns a SAFE view only: evidence_type,
// raw_value, normalized_value, confidence, source_type, captured_at —
// never listing_id/snapshot_id (internal FKs) or source_reference (can
// carry an internal fixture path or an Apify run/dataset id). Refuses
// anything not tagged PUBLIC sensitivity, even though every row this
// connector currently writes is public marketplace data — defense in
// depth matching the sensitivity taxonomy the domain already defines,
// not a guarantee only true by accident today.
async function handleEvidenceRequest(req, res, options) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: { code: 'INVALID_REQUEST', message: err.message } });
    return;
  }
  if (typeof body.id !== 'string' || body.id === '') {
    sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: 'id is required' } });
    return;
  }

  let db;
  try {
    db = openReadOnlyDb(options.dbPath);
    const repo = createRepository(db);
    const row = repo.getEvidence(body.id);
    if (!row || row.sensitivity !== 'PUBLIC') {
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no public evidence row with that id' } });
      return;
    }
    sendJson(res, 200, {
      evidenceType: row.evidence_type,
      rawValue: row.raw_value,
      normalizedValue: row.normalized_value,
      confidence: row.confidence,
      sourceType: row.source_type,
      capturedAt: row.captured_at,
    });
  } catch (err) {
    sendJson(res, 503, {
      error: { code: 'DATABASE_UNAVAILABLE', message: 'Saved database or required schema is unavailable.' },
    });
  } finally {
    db?.close();
  }
}

async function handleProductIntelligenceRequest(req, res, options, planOnly) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, {
      schemaVersion: '1.0',
      ok: false,
      error: { code: 'INVALID_REQUEST', message: err.message },
      execution: { runId: null, generatedAt: new Date().toISOString() }
    });
    return;
  }

  if (!body.input) {
    sendJson(res, 400, {
      schemaVersion: '1.0',
      ok: false,
      error: { code: 'INVALID_REQUEST', message: 'input is required' },
      execution: { runId: null, generatedAt: new Date().toISOString() }
    });
    return;
  }

  let fixturePath = options.fixturePath ?? null;
  if (body.fixtureKey) {
    const fixtureResolution = resolveFixtureKey(body.fixtureKey);
    if (!fixtureResolution.ok) {
      sendJson(res, 400, {
        schemaVersion: '1.0',
        ok: false,
        error: { code: 'INVALID_REQUEST', message: `unknown fixtureKey "${body.fixtureKey}"` },
        execution: { runId: null, generatedAt: new Date().toISOString() }
      });
      return;
    }
    fixturePath = fixtureResolution.path;
  }

  if (body.capabilities && Array.isArray(body.capabilities)) {
    const validCaps = ['PRODUCT_OVERVIEW', 'PRICE_INTELLIGENCE', 'RATING_INTELLIGENCE', 'CUSTOMER_SATISFACTION', 'VOICE_OF_CUSTOMER', 'TRAJECTORY', 'COMPETITIVE_INTELLIGENCE', 'DECISION_INTELLIGENCE', 'FULL_PRODUCT_INTELLIGENCE', 'COMPARATIVE_RANKING'];
    const invalid = body.capabilities.filter(c => !validCaps.includes(c));
    if (invalid.length > 0) {
      sendJson(res, 400, {
        schemaVersion: '1.0',
        ok: false,
        error: { code: 'UNSUPPORTED_CAPABILITY', message: `unsupported capabilities: ${invalid.join(', ')}` },
        execution: { runId: null, generatedAt: new Date().toISOString() }
      });
      return;
    }
  }

  let competitorFixturePaths = null;
  if (Array.isArray(body.competitorFixtureKeys)) {
    competitorFixturePaths = [];
    for (const key of body.competitorFixtureKeys) {
      const resolution = resolveFixtureKey(key);
      if (!resolution.ok) {
        sendJson(res, 400, {
          schemaVersion: '1.0',
          ok: false,
          error: { code: 'INVALID_REQUEST', message: `unknown fixtureKey "${key}"` },
          execution: { runId: null, generatedAt: new Date().toISOString() }
        });
        return;
      }
      competitorFixturePaths.push(resolution.path);
    }
  }

  const result = await runProductIntelligence({
    input: body.input,
    competitorInputs: body.competitorInputs ?? [],
    capabilities: body.capabilities ?? [],
    executionScope: body.executionScope ?? 'AUTO',
    freshnessPolicy: body.freshnessPolicy ?? 'REUSE',
    maxReviews: body.maxReviews,
    fixturePath,
    competitorFixturePaths,
    allowNewRun: options.allowNewRun ?? false,
    requestId: body.requestId ?? null,
    requestSource: 'http',
    dbPath: options.dbPath,
    apifyToken: options.apifyToken,
    eventSink: options.eventSink,
    intelligenceProvider: options.intelligenceProvider,
    planOnly,
  });

  if (!result.ok) {
    const errCode = result.deliveryContract?.error?.code || 'ERROR';
    let status = 500;
    if (errCode === 'INVALID_REQUEST' || errCode === 'UNSUPPORTED_CAPABILITY') status = 400;
    else if (errCode === 'NEEDS_CLARIFICATION') status = 422;
    sendJson(res, status, result.deliveryContract);
    return;
  }

  if (planOnly) {
     sendJson(res, 200, {
        acquisitionPlan: result.acquisitionPlan,
        analyticalPlan: result.analyticalPlan,
        deliveryContract: result.deliveryContract
     });
  } else {
     sendJson(res, 200, result.deliveryContract);
  }
}

export function createServer(options = {}) {
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      sendJson(res, 200, { status: 'ok', service: 'pi-core' });
      return;
    }

    if (req.method === 'GET' && req.url === '/ready') {
      let db;
      try {
        db = openReadOnlyDb(options.dbPath);
        const readiness = getReadiness(db);
        sendJson(res, readiness.ready ? 200 : 503, {
          status: readiness.ready ? 'ready' : 'not_ready',
          ...readiness,
        });
      } catch {
        sendJson(res, 503, {
          status: 'not_ready',
          ready: false,
          database: 'error',
          error: 'database readiness check failed',
        });
      } finally {
        db?.close();
      }
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/amazon/fixtures') {
      sendJson(res, 200, { fixtures: listFixtures() });
      return;
    }

    if (req.method === 'GET' && req.url.split('?')[0] === '/v1/amazon/saved-report') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const listingId = params.get('listingId');
      const reportId = params.get('reportId');
      if (!listingId || (params.has('reportId') && !reportId)) {
        sendJson(res, 400, {
          error: {
            code: 'INVALID_INPUT',
            message: 'listingId and a nonempty optional reportId are required.',
          },
        });
        return;
      }
      try {
        sendJson(res, 200, readSavedReport({ listingId, reportId, dbPath: options.dbPath }));
      } catch (error) {
        sendJson(res, error.status ?? 500, {
          error: { code: error.code ?? 'INTERNAL_ERROR', message: error.message },
        });
      }
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/amazon/listings') {
      handleRecentListingsRequest(req, res, options);
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/amazon/evidence') {
      handleEvidenceRequest(req, res, options).catch(() => {
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'unexpected server error' } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/amazon/report') {
      handleReportRequest(req, res, options).catch((err) => {
        // Defensive only — runAmazonReport/normalizeAmazonReportRequest
        // never throw for expected failure modes; this guards against a
        // genuinely unexpected programmer error. Never leak a stack trace.
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'unexpected server error' } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/amazon/history') {
      handleHistoryRequest(req, res, options).catch(() => {
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'unexpected server error' } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/amazon/compare') {
      handleCompareRequest(req, res, options).catch(() => {
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'unexpected server error' } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/amazon/decision') {
      handleDecisionRequest(req, res, options).catch(() => {
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'unexpected server error' } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/product-intelligence/plan') {
      handleProductIntelligenceRequest(req, res, options, true).catch(() => {
        sendJson(res, 500, { schemaVersion: '1.0', ok: false, error: { code: 'ERROR', message: 'unexpected server error' }, execution: { runId: null, generatedAt: new Date().toISOString() } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/product-intelligence') {
      handleProductIntelligenceRequest(req, res, options, false).catch(() => {
        sendJson(res, 500, { schemaVersion: '1.0', ok: false, error: { code: 'ERROR', message: 'unexpected server error' }, execution: { runId: null, generatedAt: new Date().toISOString() } });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/amazon/export') {
      handleExportRequest(req, res).catch(() => {
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'unexpected server error' } });
      });
      return;
    }

    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `no route for ${req.method} ${req.url}` } });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.PI_CORE_HOST ?? DEFAULT_HOST;
  const port = Number(process.env.PI_CORE_PORT ?? DEFAULT_PORT);
  
  // Use shared runtime for configuration parity with CLI
  const runtime = createProductIntelligenceRuntime();

  // Fail before accepting traffic if the configured path is not writable or
  // a migration cannot be applied. initDb is transactional and idempotent.
  // An invalid capture TTL is a configuration error: refuse to start rather
  // than serve reused captures under a policy nobody configured.
  // The same holds for the rolling 24h new-run budget (O1 G4).
  let configError = null;
  try {
    resolveCaptureTtlHours(process.env[CAPTURE_TTL_ENV]);
    resolveNewRunBudget(process.env[NEW_RUN_BUDGET_ENV]);
  } catch (err) {
    configError = err.message;
  }
  const startupDb = runtime.getDb();
  const readiness = getReadiness(startupDb);
  startupDb.close();
  if (configError) {
    process.stderr.write(JSON.stringify({ event: 'pi-core.server.invalid_config', error: configError }) + '\n');
    process.exitCode = 1;
  } else if (!readiness.ready) {
    process.stderr.write(JSON.stringify({ event: 'pi-core.server.not_ready', readiness }) + '\n');
    process.exitCode = 1;
  } else {
    const server = createServer({
      allowNewRun: runtime.allowNewRun,
      fixturePath: runtime.fixturePath,
      dbPath: runtime.dbPath,
      apifyToken: runtime.apifyToken,
      intelligenceProvider: runtime.intelligenceProvider,
      eventSink: runtime.eventSink,
    });
    server.listen(port, host, () => {
      process.stderr.write(JSON.stringify({ event: 'pi-core.server.listening', host, port }) + '\n');
    });

    const shutdown = (signal) => {
      process.stderr.write(JSON.stringify({ event: 'pi-core.server.stopping', signal }) + '\n');
      server.close(() => process.exit(0));
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  }
}
