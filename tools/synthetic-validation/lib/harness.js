// Thin wrapper around Core's REAL execution boundary
// (core/src/application/run-amazon-report.js) and its REAL read-side history
// service (core/src/application/compare-product-history.js).
//
// The harness never re-implements analysis. Every metric / trajectory /
// driver / diff is produced by unmodified Core code. The harness only:
//   1. writes a synthetic capture to a temp file,
//   2. calls runAmazonReport({ fixturePath, dbPath }) — the same function the
//      HTTP server's POST /v1/amazon/history handler calls,
//   3. optionally re-derives the whole-listing history views by calling the
//      same pure functions analyze-product.js calls (buildMetricHistory /
//      assessRatingTrajectory / assessSatisfactionDrivers / compareAnalyses),
//      so a validation over restamped-timestamp rows exercises identical code.

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runAmazonReport } from '../../../core/src/application/run-amazon-report.js';
import { compareAmazonProducts } from '../../../core/src/application/compare-products.js';
import { decideAmazonProduct } from '../../../core/src/application/decide-product.js';
import { compareProductHistory } from '../../../core/src/application/compare-product-history.js';
import { initDb } from '../../../core/src/persistence/db.js';
import { createRepository } from '../../../core/src/persistence/repository.js';
import { buildMetricHistory } from '../../../core/src/analysis/metric-history.js';
import { assessRatingTrajectory } from '../../../core/src/analysis/rating-trajectory.js';
import { assessSatisfactionDrivers } from '../../../core/src/analysis/satisfaction-drivers.js';
import { compareAnalyses } from '../../../core/src/analysis/history-analyzer.js';

const SILENT_SINK = () => {}; // event sink is a function(line); swallow pi.run JSON lines

export function makeScratch(prefix = 'lagrange-synth-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

// Run one synthetic capture through the full Core pipeline. `payloadObj` is
// the raw Amazon dataset-item shape (see payload.js). Returns the full
// runAmazonReport result ({ ok, report, listing, metricHistory,
// ratingTrajectory, satisfactionDrivers, rawPayload, analysisId, reportId }).
export async function runCapture({ dbPath, scratchDir, input, payloadObj, intelligenceProvider }) {
  const fixturePath = join(scratchDir, `cap-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(fixturePath, JSON.stringify(payloadObj));
  try {
    return await runAmazonReport({
      input,
      fixturePath,
      allowNewRun: false,
      requestSource: 'validation',
      dbPath,
      eventSink: SILENT_SINK,
      ...(intelligenceProvider ? { intelligenceProvider } : {}),
    });
  } finally {
    rmSync(fixturePath, { force: true });
  }
}

// Competitor Intelligence through Core's REAL orchestration
// (compare-products.js#compareAmazonProducts) — N synthetic payloads written
// to disposable fixture files, `allowNewRun: false` always, exactly the same
// contract runCapture uses for a single product.
export async function runComparison({ dbPath, scratchDir, inputs, payloadObjs }) {
  const fixturePaths = payloadObjs.map((p, i) => {
    const fp = join(scratchDir, `cmp-${Math.random().toString(36).slice(2)}-${i}.json`);
    writeFileSync(fp, JSON.stringify(p));
    return fp;
  });
  try {
    return await compareAmazonProducts({
      inputs,
      fixturePaths,
      allowNewRun: false,
      requestSource: 'validation',
      dbPath,
      eventSink: SILENT_SINK,
    });
  } finally {
    for (const fp of fixturePaths) rmSync(fp, { force: true });
  }
}

// Decision Intelligence through Core's REAL orchestration
// (decide-product.js#decideAmazonProduct) — same disposable-fixture-file
// contract as runCapture/runComparison.
export async function runDecision({
  dbPath,
  scratchDir,
  input,
  payloadObj,
  competitorInputs = [],
  competitorPayloadObjs = [],
}) {
  const fixturePath = join(scratchDir, `dec-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(fixturePath, JSON.stringify(payloadObj));
  const competitorFixturePaths = competitorPayloadObjs.map((p, i) => {
    const fp = join(scratchDir, `dec-cmp-${Math.random().toString(36).slice(2)}-${i}.json`);
    writeFileSync(fp, JSON.stringify(p));
    return fp;
  });
  try {
    return await decideAmazonProduct({
      input,
      competitorInputs,
      fixturePath,
      competitorFixturePaths: competitorFixturePaths.length ? competitorFixturePaths : null,
      allowNewRun: false,
      requestSource: 'validation',
      dbPath,
      eventSink: SILENT_SINK,
    });
  } finally {
    rmSync(fixturePath, { force: true });
    for (const fp of competitorFixturePaths) rmSync(fp, { force: true });
  }
}

// Read-only: classified favorable/unfavorable change (latest vs previous),
// exactly what POST /v1/amazon/history returns as `history`.
export function classifiedHistory({ dbPath, listingId }) {
  return compareProductHistory({ listingId, dbPath });
}

// Restamp a listing's analyses + their snapshots to deterministic ISO
// timestamps (oldest-first), so a temporal-span test sees weeks between
// captures instead of milliseconds. Content (metrics_json) is never touched —
// only generated_at / captured_at. Disposable-DB only.
export function restampChronology({ dbPath, listingId, isoTimestamps }) {
  const db = initDb(dbPath);
  try {
    const rows = db
      .prepare('SELECT id, snapshot_id FROM analyses WHERE listing_id = ? ORDER BY generated_at ASC, rowid ASC')
      .all(listingId);
    if (rows.length !== isoTimestamps.length) {
      throw new Error(`restampChronology: ${rows.length} analyses vs ${isoTimestamps.length} timestamps`);
    }
    const updA = db.prepare('UPDATE analyses SET generated_at = ? WHERE id = ?');
    const updS = db.prepare('UPDATE snapshots SET captured_at = ? WHERE id = ?');
    rows.forEach((r, i) => {
      updA.run(isoTimestamps[i], r.id);
      if (r.snapshot_id) updS.run(isoTimestamps[i], r.snapshot_id);
    });
  } finally {
    db.close();
  }
}

// Re-derive the whole-listing analytical views from persisted rows using the
// SAME functions analyze-product.js uses. Used after restampChronology and
// for determinism re-runs.
export function deriveViews({ dbPath, listingId }) {
  const db = initDb(dbPath);
  try {
    const repo = createRepository(db);
    const chronological = repo.getAnalysesByListing(listingId).slice().reverse();
    const metricHistory = buildMetricHistory({ analyses: chronological });
    const ratingTrajectory = assessRatingTrajectory({ metricHistory });
    const satisfactionDrivers = assessSatisfactionDrivers({ analyses: chronological });
    const rowsNewestFirst = repo.getAnalysesByListing(listingId);
    const hydrate = (row) =>
      row ? { analysisId: row.id, generatedAt: row.generated_at, metrics: JSON.parse(row.metrics_json ?? '[]') } : null;
    const classified = compareAnalyses({ current: hydrate(rowsNewestFirst[0]), previous: hydrate(rowsNewestFirst[1]) });
    return {
      analysisCount: chronological.length,
      metricHistory,
      ratingTrajectory,
      satisfactionDrivers,
      classified,
      analyses: chronological.map((r) => ({
        id: r.id,
        generatedAt: r.generated_at,
        metrics: JSON.parse(r.metrics_json ?? '[]'),
      })),
    };
  } finally {
    db.close();
  }
}

export function dbStats({ dbPath }) {
  const db = initDb(dbPath);
  try {
    const one = (sql) => db.prepare(sql).get().n;
    return {
      listings: one('SELECT COUNT(*) n FROM listings'),
      snapshots: one('SELECT COUNT(*) n FROM snapshots'),
      evidence: one('SELECT COUNT(*) n FROM evidence'),
      analyses: one('SELECT COUNT(*) n FROM analyses'),
      reports: one('SELECT COUNT(*) n FROM reports'),
      findings: one('SELECT COUNT(*) n FROM findings'),
      reviews: one('SELECT COUNT(*) n FROM reviews'),
      canonical_products: one('SELECT COUNT(*) n FROM canonical_products'),
    };
  } finally {
    db.close();
  }
}

// A metric object out of a reportModel / analysis metrics array.
export function metric(metricsOrReport, key) {
  const arr = Array.isArray(metricsOrReport) ? metricsOrReport : metricsOrReport?.metrics ?? [];
  return arr.find((m) => m && m.key === key) ?? null;
}
