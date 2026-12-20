// TIER C — STRESS / ENVELOPE CHARACTERIZATION
//
// Scales the representative workload up and measures where the current
// implementation sits: throughput, DB growth, history/report/export latency,
// deterministic reproducibility. Not a production benchmark — a single-laptop
// characterization. Correctness is spot-checked on a random sample using the
// Tier A assertion engine so "green at scale" still means "analytically
// correct at scale".

import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { buildRepresentative } from './scenarios/representative.js';
import { buildAmazonPayload } from './lib/payload.js';
import { runCapture, classifiedHistory, deriveViews, dbStats } from './lib/harness.js';
import { buildReportSections, renderReportText, renderReportHtml } from '../../core/src/rendering/report-export.js';
import { runScenario } from './run-tier-a.js';
import { deepEq } from './lib/checks.js';

function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(3);
}
function stat(arr) {
  const sum = arr.reduce((a, b) => a + b, 0);
  return { n: arr.length, meanMs: +(sum / arr.length).toFixed(3), p50: pct(arr, 50), p95: pct(arr, 95), maxMs: +Math.max(...arr).toFixed(3), totalMs: +sum.toFixed(1) };
}

export async function runTierC({ products = Number(process.env.LAGRANGE_STRESS_N || 400), sampleForCorrectness = 24 } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'lagrange-tierC-'));
  const started = performance.now();

  const t0 = performance.now();
  const scenarios = buildRepresentative(products);
  const generationMs = +(performance.now() - t0).toFixed(1);

  const dbPath = join(scratch, 'stress.db');
  const captureMs = [];
  let captureRuns = 0;
  let lastByListing = new Map();

  const ingT0 = performance.now();
  for (const s of scenarios) {
    for (let i = 0; i < s.points.length; i += 1) {
      const pt = s.points[i];
      const { payload } = buildAmazonPayload({
        asin: s.asin, title: s.title, brand: s.brand, marketplaceTag: s.marketplaceTag,
        counts: pt.counts, price: pt.price, listPrice: pt.listPrice, currency: pt.currency, omit: pt.omit,
      });
      const c0 = performance.now();
      // eslint-disable-next-line no-await-in-loop
      const res = await runCapture({ dbPath, scratchDir: scratch, input: s.asin, payloadObj: payload });
      captureMs.push(performance.now() - c0);
      captureRuns += 1;
      if (!res.ok) throw new Error(`stress capture failed for ${s.asin}: ${JSON.stringify(res.error)}`);
      lastByListing.set(s.asin, res.listing.id);
    }
  }
  const ingestionMs = +(performance.now() - ingT0).toFixed(1);

  // history retrieval latency (read-only)
  const histMs = [];
  const viewMs = [];
  for (const [, listingId] of lastByListing) {
    let x = performance.now();
    classifiedHistory({ dbPath, listingId });
    histMs.push(performance.now() - x);
    x = performance.now();
    deriveViews({ dbPath, listingId });
    viewMs.push(performance.now() - x);
  }

  // export latency on a sample
  const exportTxtMs = [];
  const exportHtmlMs = [];
  const sampleIds = [...lastByListing.entries()].slice(0, 40);
  for (const [, listingId] of sampleIds) {
    const v = deriveViews({ dbPath, listingId });
    // rebuild a bundle shape from the newest analysis' persisted report
    const bundle = {
      reportModel: buildReportModelFromViews(v),
      history: classifiedHistory({ dbPath, listingId }),
      metricHistory: v.metricHistory,
      ratingTrajectory: v.ratingTrajectory,
      satisfactionDrivers: v.satisfactionDrivers,
    };
    let x = performance.now();
    const built = buildReportSections(bundle, { locale: 'en' });
    renderReportText(built);
    exportTxtMs.push(performance.now() - x);
    x = performance.now();
    renderReportHtml(built);
    exportHtmlMs.push(performance.now() - x);
  }

  const stats = dbStats({ dbPath });
  const dbBytes = statSync(dbPath).size;

  // ---- determinism at scale: re-ingest a 10-product slice into a fresh DB
  const slice = buildRepresentative(products).slice(0, 10);
  const db2 = join(scratch, 'determ2.db');
  for (const s of slice) {
    for (const pt of s.points) {
      const { payload } = buildAmazonPayload({ asin: s.asin, title: s.title, brand: s.brand, counts: pt.counts, price: pt.price, listPrice: pt.listPrice, omit: pt.omit });
      // eslint-disable-next-line no-await-in-loop
      await runCapture({ dbPath: db2, scratchDir: scratch, input: s.asin, payloadObj: payload });
    }
  }
  let determinismOk = true;
  const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (['analysisId', 'id', 'generatedAt', 'generated_at', 'computedAt', 'observedAt', 'firstAnalysisAt', 'lastAnalysisAt', 'spanHours', 'at', 'evidenceIds', 'previousAnalysisId', 'previousGeneratedAt'].includes(k) ? null : v)));
  for (const s of slice) {
    const a = deriveViews({ dbPath, listingId: lastByListing.get(s.asin) });
    const { initDb } = await import('../../core/src/persistence/db.js');
    const db = initDb(db2);
    let bListingId;
    try {
      bListingId = db.prepare('SELECT id FROM listings WHERE external_id = ?').get(s.asin).id;
    } finally {
      db.close();
    }
    const bDb = deriveViews({ dbPath: db2, listingId: bListingId });
    if (!deepEq(strip(a.metricHistory), strip(bDb.metricHistory)) || !deepEq(strip(a.ratingTrajectory), strip(bDb.ratingTrajectory)) || !deepEq(strip(a.satisfactionDrivers), strip(bDb.satisfactionDrivers))) {
      determinismOk = false;
    }
  }

  // ---- correctness spot-check on a random sample (own fresh DBs) --------
  const rng = mulberry(products * 7 + 13);
  const picks = new Set();
  while (picks.size < Math.min(sampleForCorrectness, scenarios.length)) picks.add(Math.floor(rng() * scenarios.length));
  let sampleAssertPass = 0;
  let sampleAssertTotal = 0;
  const sampleFailures = [];
  for (const idx of picks) {
    // eslint-disable-next-line no-await-in-loop
    const r = await runScenario(scenarios[idx], scratch);
    sampleAssertPass += r.summary.pass;
    sampleAssertTotal += r.summary.total;
    for (const f of r.results.filter((x) => !x.pass)) sampleFailures.push({ key: scenarios[idx].key, name: f.name, expected: f.expected, actual: f.actual });
  }

  rmSync(scratch, { recursive: true, force: true });

  return {
    tier: 'C',
    products,
    captureRuns,
    timings: {
      generationMs,
      ingestionMs,
      perCaptureMs: stat(captureMs),
      throughputCapturesPerSec: +(captureRuns / (ingestionMs / 1000)).toFixed(1),
      classifiedHistoryReadMs: stat(histMs),
      deriveViewsMs: stat(viewMs),
      exportTxtMs: stat(exportTxtMs),
      exportHtmlMs: stat(exportHtmlMs),
      totalMs: +(performance.now() - started).toFixed(1),
    },
    database: { ...stats, bytes: dbBytes, mib: +(dbBytes / 1024 / 1024).toFixed(2), bytesPerCapture: Math.round(dbBytes / captureRuns) },
    determinismAtScaleOk: determinismOk,
    correctnessSample: {
      scenariosSampled: picks.size,
      assertions: sampleAssertTotal,
      pass: sampleAssertPass,
      fail: sampleAssertTotal - sampleAssertPass,
      failures: sampleFailures,
    },
  };
}

function buildReportModelFromViews(v) {
  // the newest analysis' metrics, wrapped in the minimal reportModel shape
  // report-export.js needs (identity/summary/metrics/findings/changeSince/
  // sourceMetadata). Pulled from deriveViews' persisted analyses.
  const latest = v.analyses[v.analyses.length - 1];
  return {
    identity: { platform: 'amazon', externalId: 'B0STRESSXX', canonicalUrl: null, marketplace: 'UNKNOWN' },
    summary: { title: 'Stress sample', metricCount: latest.metrics.length, availableMetricCount: latest.metrics.filter((m) => m.state === 'AVAILABLE').length },
    metrics: latest.metrics,
    findings: [],
    changeSince: v.analyses.length >= 2 ? { changeCount: 0, changes: [] } : null,
    sourceMetadata: { warnings: [], intelligenceMode: 'DETERMINISTIC_ONLY', provenance: { sourceReference: 'fixture:x' } },
    generatedAt: latest.generatedAt,
  };
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runTierC().then((r) => {
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
    process.exitCode = r.correctnessSample.fail === 0 && r.determinismAtScaleOk ? 0 : 1;
  });
}
