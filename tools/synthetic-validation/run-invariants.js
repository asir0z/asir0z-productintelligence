// INVARIANT SUITE (mission section 15). Each invariant is a focused test over
// Core's real pipeline / real persistence. No analysis is re-implemented.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCapture, classifiedHistory, restampChronology, deriveViews, metric } from './lib/harness.js';
import { buildAmazonPayload } from './lib/payload.js';
import { aggregatesFromCounts } from './lib/distribution.js';
import { makeCollector, deepEq } from './lib/checks.js';
import { initDb, getReadiness } from '../../core/src/persistence/db.js';
import { createRepository } from '../../core/src/persistence/repository.js';
import { buildMetricHistory } from '../../core/src/analysis/metric-history.js';
import { buildReportSections, renderReportText, renderReportHtml } from '../../core/src/rendering/report-export.js';

const MIX = {
  a: [0.05, 0.06, 0.09, 0.3, 0.5],
  b: [0.02, 0.03, 0.05, 0.2, 0.7],
  c: [0.2, 0.2, 0.2, 0.2, 0.2],
};
const counts = (probs, total) => {
  const raw = probs.map((p) => Math.round(p * total));
  raw[4] += total - raw.reduce((s, x) => s + x, 0);
  return raw;
};

function stripVolatile(obj) {
  // remove ids / timestamps so two independent runs can be compared for
  // analytical equality. Fixture observedAt is another simulated capture
  // timestamp; source-observation-time.test.js separately verifies exact
  // original timestamps, unknown time, and stale-age behavior.
  return JSON.parse(
    JSON.stringify(obj, (k, v) => {
      if (['analysisId', 'id', 'generatedAt', 'generated_at', 'computedAt', 'observedAt', 'firstAnalysisAt', 'lastAnalysisAt', 'spanHours', 'at', 'previousGeneratedAt', 'previousAnalysisId'].includes(k)) return null;
      if (k === 'evidenceIds') return null;
      return v;
    }),
  );
}

async function invChronology(scratch, c) {
  // Persist analyses with deliberately shuffled generated_at, then let Core's
  // buildMetricHistory order them. Uses the repository directly (a legitimate
  // read/compute path) — the metric values themselves come from a real run.
  const dbPath = join(scratch, 'chrono.db');
  const asin = 'B0INVCHRN1';
  const ratings = [3.6, 3.8, 4.0, 4.2, 4.4];
  for (const stars of ratings) {
    const total = 400;
    const cts = counts([0.05, 0.05, 0.1, 0.4, 0.4], total);
    const { payload } = buildAmazonPayload({ asin, title: 'Chrono', brand: 'Inv', counts: cts, price: 10, listPrice: 12, ratingOverride: stars });
    // eslint-disable-next-line no-await-in-loop
    await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  }
  const db = initDb(dbPath);
  const listingId = db.prepare('SELECT id FROM listings').get().id;
  // shuffle timestamps: assign them in REVERSE insertion order
  const rows = db.prepare('SELECT id FROM analyses WHERE listing_id=? ORDER BY rowid ASC').all(listingId);
  const base = Date.parse('2026-01-01T00:00:00.000Z');
  const shuffled = [4, 0, 3, 1, 2]; // arbitrary non-monotonic day offsets
  rows.forEach((r, i) => {
    db.prepare('UPDATE analyses SET generated_at=? WHERE id=?').run(new Date(base + shuffled[i] * 86400000).toISOString(), r.id);
  });
  const repo = createRepository(db);
  const chronological = repo.getAnalysesByListing(listingId); // newest-first by generated_at
  db.close();

  const mh = buildMetricHistory({ analyses: chronological.slice().reverse() });
  const series = mh.metrics.find((m) => m.key === 'rating_quality');
  const pointTimes = series.points.map((p) => p.generatedAt);
  const ascending = pointTimes.every((t, i) => i === 0 || Date.parse(pointTimes[i - 1]) <= Date.parse(t));
  c.check('chronology: metric-history points are time-ascending despite shuffled input', ascending, 'ascending', pointTimes);
  // With timestamps shuffled, the value order follows timestamps: day offsets
  // [4,0,3,1,2] over insertion order means chronological value order is
  // insertion indices [1,3,4,2,0] -> ratings [3.8,4.2,4.4,4.0,3.6]
  c.check('chronology: first/last follow timestamp order, not insertion order', series.first === 3.8 && series.last === 3.6, 'first=3.8,last=3.6', `first=${series.first},last=${series.last}`);
}

async function invIdentityIsolation(scratch, c) {
  // Three distinct listings, captures interleaved into ONE database.
  const dbPath = join(scratch, 'isolation.db');
  const plan = [
    { asin: 'B0INVISO01', marketplaceUrl: 'https://www.amazon.com/dp/B0INVISO01', ratings: [4.5, 4.5, 4.5] }, // flat high
    { asin: 'B0INVISO02', marketplaceUrl: 'https://www.amazon.com.tr/dp/B0INVISO02', ratings: [3.0, 3.5, 4.0] }, // rising
    { asin: 'B0INVISO03', marketplaceUrl: 'https://www.amazon.de/dp/B0INVISO03', ratings: [4.4, 4.0, 3.4] }, // falling
  ];
  for (let round = 0; round < 3; round += 1) {
    for (const p of plan) {
      const cts = counts(MIX.a, 300);
      const { payload } = buildAmazonPayload({ asin: p.asin, title: `Iso ${p.asin}`, brand: 'Iso', counts: cts, price: 20, listPrice: 25, ratingOverride: p.ratings[round] });
      // eslint-disable-next-line no-await-in-loop
      await runCapture({ dbPath, scratchDir: scratch, input: p.marketplaceUrl, payloadObj: payload });
    }
  }
  const db = initDb(dbPath);
  const repo = createRepository(db);
  const listings = db.prepare('SELECT id, external_id FROM listings').all();
  c.eq('isolation: exactly 3 listings persisted', 3, listings.length);
  for (const p of plan) {
    const row = listings.find((l) => l.external_id === p.asin);
    const chronological = repo.getAnalysesByListing(row.id).slice().reverse();
    const mh = buildMetricHistory({ analyses: chronological });
    const rq = mh.metrics.find((m) => m.key === 'rating_quality');
    const got = rq.points.map((pt) => pt.value);
    c.check(`isolation: ${p.asin} history == its own ratings only`, deepEq(got, p.ratings), p.ratings, got);
  }
  // marketplace parse isolation
  const reports = db.prepare('SELECT report_json FROM reports').all().map((r) => JSON.parse(r.report_json));
  const mk = {};
  for (const rep of reports) mk[rep.identity.externalId] = rep.identity.marketplace;
  c.eq('isolation: B0INVISO01 marketplace parsed US', 'US', mk.B0INVISO01);
  c.eq('isolation: B0INVISO02 marketplace parsed TR', 'TR', mk.B0INVISO02);
  c.eq('isolation: B0INVISO03 marketplace parsed DE', 'DE', mk.B0INVISO03);
  const ready = getReadiness(db);
  db.close();
  c.check('persistence: DB ready + integrity ok + 0 FK violations after interleaved multi-listing writes', ready.ready && ready.integrity === 'ok' && ready.foreign_key_violations === 0, 'ready/ok/0', JSON.stringify({ ready: ready.ready, integrity: ready.integrity, fk: ready.foreign_key_violations }));
}

async function invPersistenceReopen(scratch, c) {
  const dbPath = join(scratch, 'reopen.db');
  const asin = 'B0INVROPN1';
  for (const stars of [3.5, 3.9, 4.3]) {
    const { payload } = buildAmazonPayload({ asin, title: 'Reopen', brand: 'Inv', counts: counts(MIX.a, 250), price: 9, listPrice: 11, ratingOverride: stars });
    // eslint-disable-next-line no-await-in-loop
    await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  }
  const v1ListingId = (() => { const db = initDb(dbPath); try { return db.prepare('SELECT id FROM listings').get().id; } finally { db.close(); } })();
  const v1 = deriveViews({ dbPath, listingId: v1ListingId });
  // fully independent second open
  const listingId2 = (() => { const db = initDb(dbPath); try { return db.prepare('SELECT id FROM listings').get().id; } finally { db.close(); } })();
  const v2 = deriveViews({ dbPath, listingId: listingId2 });
  c.check('persistence: reopened DB yields identical analytical views', deepEq(stripVolatile(v1), stripVolatile(v2)), 'identical', 'compared');
  c.eq('persistence: analysisCount survived reopen', 3, v2.analysisCount);
}

async function invDeterminism(scratch, c) {
  // Same scenario, two independent fresh databases -> identical analysis.
  const build = async (tag) => {
    const dbPath = join(scratch, `determinism-${tag}.db`);
    const asin = 'B0INVDTRM1';
    for (const probs of [MIX.c, MIX.a, MIX.a, MIX.b, MIX.b]) {
      const { payload } = buildAmazonPayload({ asin, title: 'Determinism', brand: 'Inv', counts: counts(probs, 500), price: 33, listPrice: 40 });
      // eslint-disable-next-line no-await-in-loop
      const res = await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
      var last = res; // eslint-disable-line no-var
    }
    const listingId = (() => { const db = initDb(dbPath); try { return db.prepare('SELECT id FROM listings').get().id; } finally { db.close(); } })();
    return { last, views: deriveViews({ dbPath, listingId }) };
  };
  const r1 = await build('1');
  const r2 = await build('2');
  c.check('determinism: metricHistory identical across independent runs', deepEq(stripVolatile(r1.views.metricHistory), stripVolatile(r2.views.metricHistory)), 'identical', 'compared');
  c.check('determinism: ratingTrajectory identical', deepEq(stripVolatile(r1.views.ratingTrajectory), stripVolatile(r2.views.ratingTrajectory)), 'identical', 'compared');
  c.check('determinism: satisfactionDrivers identical', deepEq(stripVolatile(r1.views.satisfactionDrivers), stripVolatile(r2.views.satisfactionDrivers)), 'identical', 'compared');
  c.check('determinism: final reportModel.metrics identical', deepEq(stripVolatile(r1.last.report.metrics), stripVolatile(r2.last.report.metrics)), 'identical', 'compared');
}

async function invNoChange(scratch, c) {
  const dbPath = join(scratch, 'nochange.db');
  const asin = 'B0INVNOCH1';
  const { payload } = buildAmazonPayload({ asin, title: 'NoChange', brand: 'Inv', counts: counts(MIX.a, 321), price: 14.5, listPrice: 17 });
  await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  const r2 = await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  c.eq('change: identical re-capture => changeSince.changeCount == 0', 0, r2.report.changeSince?.changeCount ?? -1);
  const classified = classifiedHistory({ dbPath, listingId: r2.listing.id });
  c.eq('change: identical re-capture => 0 material classified changes', 0, classified.summary.materialChangeCount);
  c.eq('change: identical re-capture => trajectory stable', 'stable', r2.ratingTrajectory?.health);
}

async function invFirstCapture(scratch, c) {
  const dbPath = join(scratch, 'firstcap.db');
  const asin = 'B0INVFRST1';
  const { payload } = buildAmazonPayload({ asin, title: 'First', brand: 'Inv', counts: counts(MIX.a, 111), price: 5, listPrice: 6 });
  const res = await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  c.eq('first-capture: changeSince null', null, res.report.changeSince ?? null);
  c.eq('first-capture: metricHistory null', null, res.metricHistory ?? null);
  c.eq('first-capture: ratingTrajectory null', null, res.ratingTrajectory ?? null);
  c.eq('first-capture: satisfactionDrivers null', null, res.satisfactionDrivers ?? null);
  const classified = classifiedHistory({ dbPath, listingId: res.listing.id });
  c.eq('first-capture: classified baseline null', null, classified.baseline);
}

async function invRestampSpan(scratch, c) {
  const dbPath = join(scratch, 'restamp.db');
  const asin = 'B0INVSPAN1';
  for (const probs of [MIX.a, MIX.a, MIX.b]) {
    const { payload } = buildAmazonPayload({ asin, title: 'Span', brand: 'Inv', counts: counts(probs, 400), price: 8, listPrice: 9 });
    // eslint-disable-next-line no-await-in-loop
    await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  }
  const listingId = (() => { const db = initDb(dbPath); try { return db.prepare('SELECT id FROM listings').get().id; } finally { db.close(); } })();
  restampChronology({ dbPath, listingId, isoTimestamps: ['2026-01-01T00:00:00.000Z', '2026-01-08T00:00:00.000Z', '2026-01-15T00:00:00.000Z'] });
  const v = deriveViews({ dbPath, listingId });
  c.eq('restamp: spanHours == 336 (14 days) after restamp', 336, v.metricHistory.spanHours);
  c.eq('restamp: analysisCount == 3', 3, v.metricHistory.analysisCount);
}

async function invExportCorrespondence(scratch, c) {
  const dbPath = join(scratch, 'export.db');
  const asin = 'B0INVEXPT1';
  let last;
  for (const stars of [3.7, 4.0, 4.3]) {
    const cts = counts([0.06, 0.06, 0.1, 0.3, 0.48], 480);
    const { payload } = buildAmazonPayload({ asin, title: 'Exportable Widget ĞŞİÖÇÜ', brand: 'İhracat A.Ş.', counts: cts, price: 27.5, listPrice: 33, ratingOverride: stars });
    // eslint-disable-next-line no-await-in-loop
    last = await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
  }
  const bundle = {
    reportModel: last.report,
    history: classifiedHistory({ dbPath, listingId: last.listing.id }),
    metricHistory: last.metricHistory,
    ratingTrajectory: last.ratingTrajectory,
    satisfactionDrivers: last.satisfactionDrivers,
  };
  const builtEn = buildReportSections(bundle, { locale: 'en' });
  const builtTr = buildReportSections(bundle, { locale: 'tr' });
  const txtEn = renderReportText(builtEn);
  const txtTr = renderReportText(builtTr);
  const htmlEn = renderReportHtml(builtEn);

  c.check('export: TXT non-empty', txtEn.length > 200, '>200 chars', txtEn.length);
  c.check('export: TXT carries the ASIN', txtEn.includes(asin), `includes ${asin}`, txtEn.includes(asin));
  c.check('export: TXT carries the product title', txtEn.includes('Exportable Widget ĞŞİÖÇÜ'), 'title present', txtEn.includes('Exportable Widget ĞŞİÖÇÜ'));
  const rq = metric(last.report, 'rating_quality');
  c.check('export: TXT carries the rating value from Core', txtEn.includes(String(rq.value.rating)), `includes ${rq.value.rating}`, txtEn.includes(String(rq.value.rating)));
  c.check('export: TXT preserves Turkish characters verbatim', txtEn.includes('İhracat A.Ş.'), 'İhracat A.Ş.', txtEn.includes('İhracat A.Ş.'));
  c.check('export: HTML non-empty & well-formed head', htmlEn.startsWith('<!doctype html>') && htmlEn.includes('</html>'), 'doctype..</html>', htmlEn.slice(0, 15));

  // secret / internal-leak invariant — scans the EXPORTED ARTIFACTS ONLY
  // (what a user would receive), not the internal API bundle. The bundle
  // legitimately carries sourceMetadata.analysisId / provenance.sourceReference
  // ("fixture:/abs/path") — report-export.js's job is to keep those OUT of the
  // rendered TXT/HTML, which is exactly what this checks.
  const leakPatterns = [/apify/i, /\btoken\b/i, /APIFY_TOKEN/, /\/var\/folders\//, /\/Users\//, /fixture:\//, /\.db\b/, /snapshot_?[iI]d/, /analysis_?[iI]d/, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/];
  const artifacts = `${txtEn}\n${txtTr}\n${htmlEn}`;
  for (const p of leakPatterns) {
    const hit = p.exec(artifacts);
    c.check(`no-leak: exported artifact contains no ${p}`, !hit, `no match for ${p}`, hit ? hit[0] : 'clean');
  }

  // determinism of rendering (both locales)
  const txtEn2 = renderReportText(buildReportSections(bundle, { locale: 'en' }));
  const txtTr2 = renderReportText(buildReportSections(bundle, { locale: 'tr' }));
  c.check('export: EN rendering is deterministic (byte-identical on re-render)', txtEn === txtEn2, 'identical', txtEn === txtEn2);
  c.check('export: TR rendering is deterministic (byte-identical on re-render)', txtTr === txtTr2, 'identical', txtTr === txtTr2);

  // localization invariant: TR content is actually localized (headings + labels
  // + the unavailable-reason word), EN is not accidentally Turkish, and neither
  // locale drops the honest "<unavailable> — <reason>" rendering.
  c.check('export: TR report content differs from EN (localized, core/src/rendering/report-i18n.js)', txtTr !== txtEn, 'EN != TR', txtTr !== txtEn ? 'differs' : 'identical');
  c.check('export: TR carries Turkish headings/labels', txtTr.includes('PORTFOLIO Ürün Zekâsı') && txtTr.includes('Pazar yeri:') && txtTr.includes('BİLİNMEYEN VERİLER'), 'TR strings', 'checked');
  c.check('export: TR has no leftover English section headings', !/\bCUSTOMER SATISFACTION\b|\bUNAVAILABLE DATA\b|\bRATING TRAJECTORY\b/.test(txtTr), 'no EN headings', 'checked');
  c.check('export: EN unchanged — still English headings', txtEn.includes('CUSTOMER SATISFACTION') && txtEn.includes('UNAVAILABLE DATA'), 'EN headings', 'checked');
  c.check('export: both locales render "<unavailable> — <reason>", never a bare 0', /unavailable — /.test(txtEn) && /bilinmiyor — /.test(txtTr), 'unavailable reason both', 'checked');
}

export async function runInvariants() {
  const scratch = mkdtempSync(join(tmpdir(), 'lagrange-inv-'));
  const c = makeCollector('invariants');
  const started = Date.now();
  try {
    await invFirstCapture(scratch, c);
    await invNoChange(scratch, c);
    await invChronology(scratch, c);
    await invIdentityIsolation(scratch, c);
    await invPersistenceReopen(scratch, c);
    await invDeterminism(scratch, c);
    await invRestampSpan(scratch, c);
    await invExportCorrespondence(scratch, c);
  } finally {
    const anyFail = c.results.some((r) => !r.pass);
    if (!anyFail) rmSync(scratch, { recursive: true, force: true });
    else process.stdout.write(`(invariant DBs kept: ${scratch})\n`);
  }
  const s = c.summary();
  return { ...s, durationMs: Date.now() - started, results: c.results, failing: c.results.filter((r) => !r.pass) };
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runInvariants().then((s) => {
    for (const r of s.results) process.stdout.write(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}\n${r.pass ? '' : `       expected ${JSON.stringify(r.expected)} / actual ${JSON.stringify(r.actual)}\n`}`);
    process.stdout.write(`\nINVARIANTS: ${s.pass}/${s.total} — ${s.fail} failing (${s.durationMs}ms)\n`);
    process.exitCode = s.fail === 0 ? 0 : 1;
  });
}
