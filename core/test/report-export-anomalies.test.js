import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildReportSections, renderReportText, renderReportHtml, ReportBundleError } from '../src/rendering/report-export.js';
import { metricAnomaliesForResponse, THRESHOLDS, validateMetricAnomalies } from '../src/analysis/metric-anomalies.js';
import { readSavedReport } from '../src/application/read-saved-report.js';
import { createServer } from '../src/server.js';
import { seedSavedReports } from './helpers/saved-report-fixture.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(HERE, 'fixtures', 'export-golden');

function savedBundle(t, options) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-export-anom-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 's.db');
  const f = seedSavedReports(dbPath, options);
  return readSavedReport({ dbPath, listingId: f.listing.id, reportId: f.reports[2].id });
}
const render = (bundle, locale) => {
  const built = buildReportSections(bundle, { locale });
  return { txt: renderReportText(built), html: renderReportHtml(built) };
};

// Real metric-anomalies-v1 output (the same projection the API returns).
const freshness = (observedAt) => ({ key: 'source_freshness', label: 'Source freshness', state: 'AVAILABLE', value: { ageHours: 1, tier: 'fresh', observedAt }, evidenceIds: [] });
const price = (amount) => ({ key: 'price_observation', label: 'Price', state: 'AVAILABLE', value: { amount, currency: 'USD' }, evidenceIds: [] });
const bsr = (rank, category = 'Mugs') => ({ key: 'category_rank', label: 'Best Sellers Rank', state: 'AVAILABLE', value: { category, rank, ranks: [{ category, rank }] }, unit: category, evidenceIds: [] });
function anomaliesFor(rows, { withTimes = true } = {}) {
  return metricAnomaliesForResponse({
    analyses: rows.map((metrics, i) => ({
      analysisId: `internal-analysis-${i}`,
      generatedAt: `2026-10-1${i}T00:00:00.000Z`,
      metrics: [...metrics, ...(withTimes ? [freshness(`2026-10-1${i}T00:00:00.000Z`)] : [])],
    })),
  });
}

// --- backward compatibility ------------------------------------------------

// Golden files were produced by the export code on main BEFORE this feature
// (0c67dd2), from deterministic seeded bundles of the pre-anomaly shape.
for (const name of ['saved-bundle', 'reportmodel-only']) {
  test(`byte-identical export for an old-shape ${name} bundle (no metricAnomalies field), EN + TR, TXT + HTML`, (t) => {
    const saved = savedBundle(t);
    delete saved.metricAnomalies;
    const bundle = name === 'saved-bundle' ? saved : { reportModel: saved.reportModel };
    for (const locale of ['en', 'tr']) {
      const { txt, html } = render(bundle, locale);
      assert.equal(txt, readFileSync(join(GOLDEN, `${name}.${locale}.txt`), 'utf8'), `${name} ${locale} txt`);
      assert.equal(html, readFileSync(join(GOLDEN, `${name}.${locale}.html`), 'utf8'), `${name} ${locale} html`);
    }
  });
}

test('with metricAnomalies present, every pre-existing section is unchanged; only the Anomalies section is added', (t) => {
  const saved = savedBundle(t);
  const withField = { ...saved, metricAnomalies: anomaliesFor([[price(30)], [price(30)], [price(20)]]) };
  delete saved.metricAnomalies;
  for (const locale of ['en', 'tr']) {
    const before = buildReportSections(saved, { locale }).sections;
    const after = buildReportSections(withField, { locale }).sections;
    assert.equal(after.length, before.length + 1);
    const added = after.findIndex((s) => !before.some((b) => b.heading === s.heading));
    assert.equal(after[added].heading, locale === 'en' ? 'Anomalies' : 'Anomaliler');
    assert.deepEqual(after.filter((_, i) => i !== added), before);
  }
});

// --- rendering ---------------------------------------------------------------

test('anomalies render type, direction, before/after values, source observation times, rule and method — EN + TR', () => {
  const metricAnomalies = anomaliesFor([[price(30), bsr(100)], [price(30), bsr(100)], [price(20), bsr(400)]]);
  assert.deepEqual(metricAnomalies.anomalies.map((a) => a.type), ['price_all_time_low', 'price_sudden_change', 'bsr_shift']);
  const bundle = { reportModel: { summary: { title: 'Mug' }, identity: { externalId: 'B0X' }, metrics: [], findings: [], sourceMetadata: { warnings: [] } }, metricAnomalies };
  const expect = {
    en: ['ANOMALIES', 'New lowest price [latest]', 'Sudden price change [latest]', 'Best Sellers Rank shift [latest]',
      '30 USD → 20 USD (down, -33.33%)', '#100 (Mugs) → #400 (Mugs) (rank worsened, x4)',
      'observed 2026-10-12T00:00:00.000Z, compared with 2026-10-11T00:00:00.000Z',
      `Rule: price moved at least ${THRESHOLDS.price_sudden_change.minAbsPct}% between consecutive observations.`,
      'Method: metric-anomalies-v1', 'Anomalies found: 3 (3 at the latest observation). Checks evaluated: 3/6.',
      'Check — Rating drop: metric unavailable (0/2 observations)',
      'Check — New lowest price: evaluated (3/3 observations)'],
    tr: ['ANOMALİLER', 'En düşük fiyat [son]', 'Ani fiyat değişimi [son]', 'Kategori sıralamasında (BSR) kayma [son]',
      '30 USD → 20 USD (düştü, -33.33%)', '#100 (Mugs) → #400 (Mugs) (sıralama kötüleşti, x4)',
      'gözlem 2026-10-12T00:00:00.000Z, karşılaştırılan 2026-10-11T00:00:00.000Z',
      'Kural: ardışık gözlemler arasında fiyat en az %15 değişti.', 'Yöntem: metric-anomalies-v1',
      'Bulunan anomali: 3 (son gözlemde 3). Değerlendirilen kontrol: 3/6.', 'Kontrol — Puan düşüşü: metrik yok (0/2 gözlem)'],
  };
  for (const locale of ['en', 'tr']) {
    const { txt, html } = render(bundle, locale);
    for (const s of expect[locale]) assert.ok(txt.includes(s), `${locale} txt: ${s}`);
    assert.ok(html.includes(locale === 'en' ? '<h2>Anomalies</h2>' : '<h2>Anomaliler</h2>'), `${locale} html heading`);
    assert.ok(html.includes('<th>' + (locale === 'en' ? 'Best Sellers Rank shift [latest]' : 'Kategori sıralamasında (BSR) kayma [son]') + '</th>'));
    // Internal ids never reach the artifact.
    assert.doesNotMatch(txt + html, /internal-analysis-/);
  }
});

test('null metricAnomalies says history is insufficient; it is not a "no anomaly" result', () => {
  const base = { reportModel: { summary: {}, identity: {}, metrics: [], findings: [], sourceMetadata: { warnings: [] } }, metricAnomalies: null };
  assert.match(render(base, 'en').txt, /ANOMALIES\n-+\nNeeds at least two analyses for this product\./);
  assert.match(render(base, 'tr').txt, /ANOMALİLER\n-+\nBu ürün için en az iki analiz gerekir\./);
  assert.doesNotMatch(render(base, 'en').txt, /No anomaly/);
});

test('nothing evaluated (unknown source times) renders "Not evaluated", never "no anomaly", and lists why per check', () => {
  const metricAnomalies = anomaliesFor([[price(30)], [price(10)]], { withTimes: false });
  assert.equal(metricAnomalies.status, 'insufficient_data');
  const bundle = { reportModel: { summary: {}, identity: {}, metrics: [], findings: [], sourceMetadata: { warnings: [] } }, metricAnomalies };
  const en = render(bundle, 'en').txt;
  assert.match(en, /Not evaluated: no check had enough verified source observations\. This is not a "no anomaly" result\./);
  assert.doesNotMatch(en, /No anomaly in the evaluated/);
  assert.match(en, /Check — Sudden price change: unknown source time \(0\/2 observations\)/);
  const tr = render(bundle, 'tr').txt;
  assert.match(tr, /Değerlendirilmedi: hiçbir kontrol için yeterli doğrulanmış kaynak gözlemi yok\./);
  assert.match(tr, /Kontrol — Ani fiyat değişimi: kaynak zamanı bilinmiyor/);
});

test('zero anomalies among evaluated checks names how many were evaluated; omitted older anomalies are stated', () => {
  const quiet = anomaliesFor([[price(30)], [price(29.5)]]);
  const bundle = { reportModel: { summary: {}, identity: {}, metrics: [], findings: [], sourceMetadata: { warnings: [] } }, metricAnomalies: quiet };
  assert.match(render(bundle, 'en').txt, /No anomaly in the evaluated checks \(1\)\. Checks that were not evaluated are listed below; they are not a clean result\./);
  const omitted = { ...bundle, metricAnomalies: { ...anomaliesFor([[price(30)], [price(20)]]), omittedAnomalyCount: 7 } };
  assert.match(render(omitted, 'en').txt, /Older anomalies not listed: 7\./);
  assert.match(render(omitted, 'tr').txt, /Listelenmeyen eski anomali: 7\./);
});

test('a hostile category name is escaped in HTML', () => {
  const metricAnomalies = anomaliesFor([[bsr(100, '<script>x</script>')], [bsr(400, '<script>x</script>')]]);
  const bundle = { reportModel: { summary: {}, identity: {}, metrics: [], findings: [], sourceMetadata: { warnings: [] } }, metricAnomalies };
  const { html } = render(bundle, 'en');
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
});

test('every anomaly rule names the same thresholds the detector uses (EN and TR)', () => {
  const metricAnomalies = anomaliesFor([[price(30)], [price(30)], [price(20)]]);
  const bundle = { reportModel: { summary: {}, identity: {}, metrics: [], findings: [], sourceMetadata: { warnings: [] } }, metricAnomalies };
  const en = render(bundle, 'en').txt;
  assert.ok(en.includes(`at least ${THRESHOLDS.price_all_time_low.minBelowPriorMinPct}% below the lowest of ${THRESHOLDS.price_all_time_low.minPriorObservations} or more earlier observations`));
  assert.ok(render(bundle, 'tr').txt.includes(`en az ${THRESHOLDS.price_all_time_low.minPriorObservations} önceki gözlemin en düşüğünden en az %${THRESHOLDS.price_all_time_low.minBelowPriorMinPct} daha düşük`));
});

// --- API -----------------------------------------------------------------------

async function withServer(t, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-export-api-'));
  const server = createServer({ fixturePath: join(HERE, 'fixtures', 'amazon', 'raw-product.json'), dbPath: join(dir, 'pi.db') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: path === '/v1/amazon/export' ? await res.text() : await res.json() };
  };
  await fn(post);
}

test('POST /v1/amazon/report and /history carry metricAnomalies additively: null on the first analysis, judged after', async (t) => {
  await withServer(t, async (post) => {
    const first = await post('/v1/amazon/report', { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' });
    assert.equal(first.status, 200);
    assert.equal(first.body.metricAnomalies, null);
    for (const key of ['piMeta', 'metrics', 'findings', 'warnings', 'reportModel', 'deliverySummary', 'title']) {
      assert.ok(Object.hasOwn(first.body, key), `existing /report field ${key} kept`);
    }
    const second = await post('/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_3' });
    assert.equal(second.status, 200);
    for (const key of ['piMeta', 'reportModel', 'history', 'metricHistory', 'ratingTrajectory', 'satisfactionDrivers']) {
      assert.ok(Object.hasOwn(second.body, key), `existing /history field ${key} kept`);
    }
    const anomalies = second.body.metricAnomalies;
    assert.equal(anomalies.anomaliesId, 'metric-anomalies-v1');
    assert.equal(anomalies.checks.length, 6);
    assert.equal(Object.hasOwn(anomalies, 'thresholds'), false);
    assert.equal(typeof anomalies.omittedAnomalyCount, 'number');
    // Never persisted: the stored report row and the response reportModel carry no anomaly data.
    assert.doesNotMatch(JSON.stringify(second.body.reportModel), /metricAnomalies|metric-anomalies/);

    // The export renders the section from that bundle; a reportModel-only body (today's n8n) does not.
    const html = await post('/v1/amazon/export', { format: 'html', locale: 'tr', report: second.body });
    assert.equal(html.status, 200);
    assert.match(html.body, /<h2>Anomaliler<\/h2>/);
    const bare = await post('/v1/amazon/export', { format: 'html', locale: 'tr', report: { reportModel: second.body.reportModel } });
    assert.doesNotMatch(bare.body, /Anomaliler|Anomalies/);
  });
});

test('saved-report bundles export their own anomalies (as of that saved analysis)', (t) => {
  const prices = [30, 30, 20, 40, 10];
  const bundle = savedBundle(t, { priceFor: (i) => prices[i], observedAtFor: (i) => `2020-01-0${i + 1}T12:00:00.000Z` });
  const { txt } = render(bundle, 'en');
  assert.match(txt, /New lowest price \[latest\]: 30 USD → 20 USD/);
  assert.doesNotMatch(txt, /→ 10 USD|→ 40 USD/, 'later analyses never leak into an older saved report');
});

// --- Mission 64 regression: malformed input, controlled errors, wording -----

const MODEL = { summary: {}, identity: {}, metrics: [], findings: [], sourceMetadata: { warnings: [] } };
const VALID = () => anomaliesFor([[price(30), bsr(100)], [price(30), bsr(100)], [price(20), bsr(400)]]);
const MALFORMED = {
  'string top level': 'x',
  'array top level': [],
  'number top level': 5,
  'boolean top level': true,
  'missing arrays': {},
  'null anomaly entry': { ...VALID(), anomalies: [null] },
  'null check entry': { ...VALID(), checks: [null] },
  'anomalies not an array': { ...VALID(), anomalies: {} },
  'unknown anomaly type': { ...VALID(), anomalies: [{ ...VALID().anomalies[0], type: '<img src=x>' }] },
  'non-numeric value': { ...VALID(), anomalies: [{ ...VALID().anomalies[0], current: { value: 'NaN', observedAt: 't' } }] },
  'missing previous': { ...VALID(), anomalies: [{ ...VALID().anomalies[0], previous: null }] },
  'bad direction': { ...VALID(), anomalies: [{ ...VALID().anomalies[0], direction: 'sideways' }] },
  'non-object change': { ...VALID(), anomalies: [{ ...VALID().anomalies[0], change: 3 }] },
  'unknown check status': { ...VALID(), checks: [{ ...VALID().checks[0], status: '<script>' }] },
  'negative count': { ...VALID(), anomalyCount: -1 },
  'fractional observations': { ...VALID(), checks: [{ ...VALID().checks[0], observations: 1.5 }] },
};

test('every malformed metricAnomalies shape is refused with a ReportBundleError naming the problem, never a TypeError', () => {
  for (const [name, metricAnomalies] of Object.entries(MALFORMED)) {
    assert.throws(
      () => buildReportSections({ reportModel: MODEL, metricAnomalies }, { locale: 'en' }),
      (err) => err instanceof ReportBundleError && /^metricAnomalies/.test(err.message) && !/Cannot read|undefined|null \(/.test(err.message),
      name,
    );
  }
});

test('undefined / null / valid keep their three distinct meanings', () => {
  const sections = (metricAnomalies) => buildReportSections({ reportModel: MODEL, ...(metricAnomalies === undefined ? {} : { metricAnomalies }) }, { locale: 'en' }).sections;
  assert.equal(sections(undefined).some((s) => s.heading === 'Anomalies'), false);
  assert.equal(sections(null).find((s) => s.heading === 'Anomalies').emptyText, 'Needs at least two analyses for this product.');
  assert.ok(sections(VALID()).find((s) => s.heading === 'Anomalies').rows.length > 0);
});

test('the validator accepts every projection Core itself produces (500 seeded random histories)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let withAnomalies = 0;
  for (let c = 0; c < 500; c += 1) {
    const n = 2 + Math.floor(rnd() * 6);
    const rows = Array.from({ length: n }, () => [
      price(Math.round((10 + rnd() * 40) * 100) / 100),
      bsr(1 + Math.floor(rnd() * 500), rnd() < 0.8 ? 'Mugs' : 'Kitchen'),
      { key: 'rating_quality', label: 'Rating', state: 'AVAILABLE', value: { rating: Math.round((3 + rnd() * 2) * 10) / 10 }, evidenceIds: [] },
      { key: 'review_volume', label: 'Reviews', state: 'AVAILABLE', value: { count: Math.floor(rnd() * 400) }, evidenceIds: [] },
    ]);
    const projection = anomaliesFor(rows, { withTimes: rnd() < 0.9 });
    assert.equal(validateMetricAnomalies(projection), null, `case ${c}`);
    if (projection.anomalyCount > 0) withAnomalies += 1;
  }
  assert.ok(withAnomalies > 100, 'the sample exercises real anomalies');
});

test('POST /v1/amazon/export: malformed metricAnomalies -> clean 400 with the controlled message; no TypeError text', async (t) => {
  await withServer(t, async (post) => {
    for (const [name, metricAnomalies] of Object.entries(MALFORMED)) {
      const res = await post('/v1/amazon/export', { format: 'html', report: { reportModel: MODEL, metricAnomalies } });
      assert.equal(res.status, 400, name);
      const body = JSON.parse(res.body);
      assert.equal(body.error.code, 'INVALID_INPUT', name);
      assert.match(body.error.message, /^metricAnomalies/, name);
      assert.doesNotMatch(body.error.message, /Cannot read properties|TypeError|at \//, name);
    }
    // A failure the exporter did not anticipate never echoes the runtime error text either.
    const res = await post('/v1/amazon/export', { format: 'html', report: { reportModel: { ...MODEL, metrics: 'not-an-array' } } });
    assert.equal(res.status, 400);
    assert.deepEqual(JSON.parse(res.body).error, { code: 'INVALID_INPUT', message: 'the report bundle could not be rendered' });
  });
});

test('English wording reads correctly at a count of one (no "1 anomalies" / "1 of 1 checks")', () => {
  const one = anomaliesFor([[price(30)], [price(20)]]);
  assert.equal(one.anomalyCount, 1);
  const txt = render({ reportModel: MODEL, metricAnomalies: one }, 'en').txt;
  assert.match(txt, /Anomalies found: 1 \(1 at the latest observation\)\. Checks evaluated: 1\/6\./);
  assert.doesNotMatch(txt, /\b1 anomalies\b|\b1 of \d+ checks\b|\b1 older anomalies\b|in the 1 evaluated checks/);
  const omitted = render({ reportModel: MODEL, metricAnomalies: { ...one, omittedAnomalyCount: 1 } }, 'en').txt;
  assert.match(omitted, /Older anomalies not listed: 1\./);
});
