import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { seedSavedReports } from './helpers/saved-report-fixture.js';
import { readSavedReport } from '../src/application/read-saved-report.js';
import { metricAnomaliesForResponse, MAX_RESPONSE_ANOMALIES } from '../src/analysis/metric-anomalies.js';
import { openReadOnlyDb } from '../src/persistence/db.js';
import { createServer } from '../src/server.js';
import { buildReportSections, renderReportText, renderReportHtml } from '../src/rendering/report-export.js';
import { localizeHistoryResponse } from '../src/rendering/live-i18n.js';

function setup(t, options) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-saved-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'test.db');
  return { dbPath, ...seedSavedReports(dbPath, options) };
}
function fingerprint(dbPath) {
  const db = openReadOnlyDb(dbPath);
  try {
    const counts = Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
      .map(({ name }) => [name, db.prepare(`SELECT count(*) n FROM "${name}"`).get().n]));
    return { hash: createHash('sha256').update(readFileSync(dbPath)).digest('hex'), counts };
  } finally { db.close(); }
}
function read(f, i = 2) { return readSavedReport({ dbPath: f.dbPath, listingId: f.listing.id, reportId: f.reports[i].id }); }
function mutate(f, sql, ...args) {
  const db = new DatabaseSync(f.dbPath);
  db.exec('PRAGMA foreign_keys = OFF');
  try { db.prepare(sql).run(...args); } finally { db.close(); }
}

test('saved C reopens canonical report + listing + analysis, with A/B/C context and currency compatibility', t => {
  const f = setup(t);
  const before = fingerprint(f.dbPath);
  const bundle = read(f);
  assert.equal(bundle.piMeta.reportId, f.reports[2].id);
  assert.equal(bundle.piMeta.analysisId, f.analyses[2].id);
  assert.equal(bundle.listing.id, f.listing.id);
  assert.equal(bundle.reportModel.summary.title, 'Saved ceramic mug');
  assert.equal(bundle.history.analysisCount, 3);
  assert.equal(bundle.history.current.analysisId, f.analyses[2].id);
  assert.equal(bundle.history.baseline.analysisId, f.analyses[1].id);
  assert.equal(bundle.metricHistory.analysisCount, 3);
  assert.equal(bundle.metricHistory.lastAnalysisAt, f.analyses[2].generated_at);
  assert.equal(bundle.reportModel.metrics[0].value.currency, 'USD');
  assert.equal(bundle.metricHistory.metrics[0].unit, 'USD');
  assert.deepEqual(fingerprint(f.dbPath), before);
  assert.equal(readSavedReport({ dbPath: f.dbPath, listingId: f.listing.id }).piMeta.reportId, f.reports[4].id);
});

test('history anchor excludes later inserts even with tied or backdated generation timestamps', t => {
  const f = setup(t);
  mutate(f, 'UPDATE analyses SET generated_at = ? WHERE id IN (?, ?)', f.analyses[2].generated_at, f.analyses[3].id, f.analyses[4].id);
  assert.equal(read(f).history.analysisCount, 3);
  mutate(f, 'UPDATE analyses SET generated_at = ? WHERE id = ?', f.analyses[0].generated_at, f.analyses[4].id);
  assert.equal(read(f).history.analysisCount, 3);
  mutate(f, 'UPDATE analyses SET generated_at = ?', f.analyses[2].generated_at);
  assert.equal(read(f).history.analysisCount, 3);
});

for (const [sourceReference, sourceClass] of [['fixture:/secret/file', 'fixture'], ['apify:run:secret/dataset:secret', 'provider-backed'], ['legacy:/secret/file', 'unknown']]) {
  test(`safe ${sourceClass} provenance, unknown observation stays unknown, EN/TR and export use loaded work`, t => {
    const f = setup(t, { sourceReference });
    const before = fingerprint(f.dbPath);
    const bundle = read(f);
    assert.equal(bundle.saved.sourceClass, sourceClass);
    assert.equal(bundle.saved.sourceObservedAt, null);
    assert.notEqual(bundle.saved.reportGeneratedAt, null);
    assert.doesNotMatch(JSON.stringify(bundle), /secret|private|sourceReference|intelligenceError/);
    for (const locale of ['en', 'tr', 'en']) {
      const localized = localizeHistoryResponse(bundle, locale);
      assert.equal(localized.saved.sourceObservedAt, null);
      const sections = buildReportSections(bundle, { locale });
      assert.match(renderReportText(sections), locale === 'en' ? /SAVED HISTORICAL RESULT/ : /KAYITLI GEÇMİŞ SONUÇ/); // locale-correct Turkish uppercase (i -> İ)
      assert.match(renderReportHtml(sections), /Saved ceramic mug/);
    }
    assert.deepEqual(fingerprint(f.dbPath), before);
  });
}

test('stale provider capture opens without capture files, token, budget or any provider/acquisition access', async t => {
  const f = setup(t, { sourceReference: 'apify:run:gone/dataset:gone', sourceObservedAt: '2020-01-01T00:00:00.000Z' });
  let calls = 0;
  const forbidden = () => { calls++; throw new Error('provider/acquisition reached'); };
  const options = { dbPath: f.dbPath, intelligenceProvider: { name: 'fail-on-use', analyze: forbidden }, eventSink: forbidden };
  for (const key of ['fixturePath', 'apifyToken', 'allowNewRun']) Object.defineProperty(options, key, { get: forbidden });
  const server = createServer(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const transport = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, ...args) => {
    if (!String(url).startsWith(base + '/')) return forbidden();
    return transport(url, ...args);
  });
  const before = fingerprint(f.dbPath);
  for (const path of ['/ready', '/v1/amazon/listings']) assert.equal((await fetch(base + path)).status, 200);
  const res = await fetch(`${base}/v1/amazon/saved-report?listingId=${f.listing.id}&reportId=${f.reports[2].id}`);
  assert.equal(res.status, 200);
  const bundle = await res.json();
  assert.equal(bundle.saved.sourceObservedAt, '2020-01-01T00:00:00.000Z');
  const evidence = await fetch(base + '/v1/amazon/evidence', { method: 'POST', body: JSON.stringify({ id: f.evidence.id }) });
  assert.equal(evidence.status, 200);
  for (const format of ['txt', 'html']) {
    const exp = await fetch(base + '/v1/amazon/export', { method: 'POST', body: JSON.stringify({ report: bundle, locale: 'tr', format }) });
    assert.equal(exp.status, 200);
  }
  assert.equal(calls, 0);
  assert.deepEqual(fingerprint(f.dbPath), before);
  assert.equal(existsSync(f.dbPath + '-wal'), false);
  assert.equal(existsSync(f.dbPath + '-journal'), false);
});

test('strict connection rejects writes and missing databases are never initialized', t => {
  const f = setup(t);
  const db = openReadOnlyDb(f.dbPath);
  assert.throws(() => db.exec('DELETE FROM reports'), /readonly/i);
  assert.throws(() => db.exec('CREATE TABLE accidental (id TEXT)'), /readonly/i);
  db.close();
  const missing = f.dbPath + '.missing';
  assert.throws(() => readSavedReport({ listingId: f.listing.id, dbPath: missing }), { code: 'DATABASE_UNAVAILABLE' });
  assert.equal(existsSync(missing), false);
  writeFileSync(missing, '');
  assert.throws(() => readSavedReport({ listingId: f.listing.id, dbPath: missing }), { code: 'DATABASE_UNAVAILABLE' });
  assert.equal(readFileSync(missing).length, 0);
});

for (const [name, change, code] of [
  ['listing missing', f => mutate(f, 'DELETE FROM listings'), 'LISTING_NOT_FOUND'],
  ['report missing', f => mutate(f, 'DELETE FROM reports'), 'REPORT_NOT_FOUND'],
  ['analysis missing', f => mutate(f, 'DELETE FROM analyses'), 'ANALYSIS_MISSING'],
  ['malformed report', f => mutate(f, "UPDATE reports SET report_json = '{broken'"), 'MALFORMED_STORED_REPORT'],
  ['unsupported legacy', f => mutate(f, "UPDATE reports SET report_json = '{}'"), 'UNSUPPORTED_STORED_REPORT'],
  ['malformed nested metrics', f => { const r = JSON.parse(f.reports[2].report_json); r.metrics = [null]; mutate(f, 'UPDATE reports SET report_json = ?', JSON.stringify(r)); }, 'MALFORMED_STORED_REPORT'],
  ['malformed analysis', f => mutate(f, "UPDATE analyses SET metrics_json = '{}'"), 'MALFORMED_STORED_ANALYSIS'],
]) test(`deterministic failure: ${name}`, t => {
  const f = setup(t); change(f);
  const before = fingerprint(f.dbPath);
  assert.throws(() => read(f), { code });
  assert.deepEqual(fingerprint(f.dbPath), before);
});

test('legacy optional sections are explicitly unavailable; changes reconstruct from anchored persisted analyses', t => {
  const f = setup(t);
  const report = JSON.parse(f.reports[2].report_json);
  delete report.customerThemes;
  delete report.changeSince;
  delete report.sourceMetadata.provenance;
  mutate(f, 'UPDATE reports SET report_json = ? WHERE id = ?', JSON.stringify(report), f.reports[2].id);
  const before = fingerprint(f.dbPath);
  const bundle = read(f);
  assert.deepEqual(bundle.saved.unavailableSections, ['customerThemes']);
  assert.deepEqual(bundle.reportModel.customerThemes, []);
  assert.equal(bundle.saved.sourceClass, 'fixture'); // selected report's cited evidence
  assert.equal(bundle.saved.sourceObservedAt, null);
  assert.equal(bundle.reportModel.changeSince.previousAnalysisId, f.analyses[1].id);
  assert.equal(bundle.reportModel.changeSince.changes[0].unit, 'USD');
  assert.deepEqual(fingerprint(f.dbPath), before);
});

test('saved HTTP contract returns deterministic errors without fallback or initialization', async t => {
  const f = setup(t);
  const server = createServer({ dbPath: f.dbPath });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/v1/amazon/saved-report`;
  for (const [query, status, code] of [
    ['', 400, 'INVALID_INPUT'], ['?listingId=missing', 404, 'LISTING_NOT_FOUND'],
    [`?listingId=${f.listing.id}&reportId=missing`, 404, 'REPORT_NOT_FOUND'],
  ]) {
    const response = await fetch(base + query);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  }
  mutate(f, "UPDATE reports SET report_json = '{broken'");
  const before = fingerprint(f.dbPath);
  const response = await fetch(`${base}?listingId=${f.listing.id}`);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, 'MALFORMED_STORED_REPORT');
  assert.deepEqual(fingerprint(f.dbPath), before);
});



test('saved report carries metric-anomalies-v1 as of its own analysis, never later analyses, and never persists it', t => {
  // A=30, B=30, C=20 (the saved report), then D=40, E=10 recorded later.
  const prices = [30, 30, 20, 40, 10];
  const f = setup(t, { priceFor: (i) => prices[i], observedAtFor: (i) => `2020-01-0${i + 1}T12:00:00.000Z` });
  const before = fingerprint(f.dbPath);
  const anomalies = read(f).metricAnomalies;
  assert.equal(anomalies.anomaliesId, 'metric-anomalies-v1');
  assert.equal(anomalies.analysisCount, 3);
  assert.deepEqual(anomalies.anomalies.map((a) => [a.type, a.previous.value, a.current.value, a.latest]), [
    ['price_all_time_low', 30, 20, true],
    ['price_sudden_change', 30, 20, true],
  ]);
  assert.ok(anomalies.anomalies.every((a) => a.current.observedAt <= '2020-01-03T12:00:00.000Z'), 'no later observation leaks in');
  assert.equal(anomalies.checks.find((c) => c.type === 'rating_drop').status, 'unavailable');
  // Lean response: the constant threshold table is not repeated per report.
  assert.equal(Object.hasOwn(anomalies, 'thresholds'), false);
  assert.match(anomalies.method, /metric-anomalies-v1/);
  // Derived at read time only: stored report_json is untouched.
  const db = openReadOnlyDb(f.dbPath);
  try {
    const stored = db.prepare('SELECT report_json FROM reports WHERE id = ?').get(f.reports[2].id).report_json;
    assert.doesNotMatch(stored, /metricAnomalies|metric-anomalies/);
  } finally { db.close(); }
  assert.deepEqual(fingerprint(f.dbPath), before);
});

test('saved report without source observation times reports why, and fabricates no anomaly', t => {
  const f = setup(t, { priceFor: (i) => [30, 30, 10, 40, 10][i] }); // a -66% move, but no observedAt
  const anomalies = read(f).metricAnomalies;
  assert.equal(anomalies.anomalyCount, 0);
  assert.equal(anomalies.status, 'insufficient_data');
  assert.equal(anomalies.checks.find((c) => c.type === 'price_sudden_change').status, 'unknown_source_time');
});

test('the first saved report of a listing has no history, so metricAnomalies is null', t => {
  const f = setup(t, { observedAtFor: (i) => `2020-01-0${i + 1}T12:00:00.000Z` });
  assert.equal(read(f, 0).metricAnomalies, null);
});

test('saved HTTP route returns metricAnomalies additively', async t => {
  const prices = [30, 30, 20, 40, 10];
  const f = setup(t, { priceFor: (i) => prices[i], observedAtFor: (i) => `2020-01-0${i + 1}T12:00:00.000Z` });
  const server = createServer({ dbPath: f.dbPath });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/amazon/saved-report?listingId=${f.listing.id}&reportId=${f.reports[2].id}`);
  assert.equal(response.status, 200);
  const body = await response.json();
  for (const key of ['piMeta', 'saved', 'listing', 'reportModel', 'history', 'metricHistory', 'ratingTrajectory', 'satisfactionDrivers']) {
    assert.ok(Object.hasOwn(body, key), `existing field ${key} kept`);
  }
  assert.equal(body.metricAnomalies.anomalyCount, 2);
});

test('saved metricAnomalies keeps only the most recent anomalies and counts the rest', () => {
  // 30 observations alternating 20 <-> 30 (+-50% / -33%): 29 sudden price changes.
  const analyses = Array.from({ length: 30 }, (_, i) => {
    const at = new Date(Date.UTC(2020, 0, 1 + i)).toISOString();
    return {
      analysisId: `x${i}`,
      generatedAt: at,
      metrics: [
        { key: 'price_observation', label: 'Price', state: 'AVAILABLE', value: { amount: i % 2 ? 30 : 20, currency: 'USD' }, evidenceIds: [] },
        { key: 'source_freshness', label: 'Source freshness', state: 'AVAILABLE', value: { observedAt: at }, evidenceIds: [] },
      ],
    };
  });
  const anomalies = metricAnomaliesForResponse({ analyses });
  assert.equal(anomalies.anomalyCount, 29);
  assert.equal(anomalies.anomalies.length, MAX_RESPONSE_ANOMALIES);
  assert.equal(anomalies.omittedAnomalyCount, 29 - MAX_RESPONSE_ANOMALIES);
  // the most recent are the ones kept, and the latest one is among them
  assert.equal(anomalies.anomalies.at(-1).observedAt, analyses.at(-1).generatedAt);
  assert.equal(anomalies.anomalies[0].observedAt, analyses[30 - MAX_RESPONSE_ANOMALIES].generatedAt);
  assert.equal(Object.hasOwn(anomalies, 'thresholds'), false);
});
