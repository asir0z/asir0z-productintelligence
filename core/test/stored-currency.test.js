import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  listingCurrencyMarketplace,
  canonicalizeMetricCurrencies,
  withCanonicalStoredCurrency,
} from '../src/application/stored-currency.js';
import { compareAnalyses } from '../src/analysis/history-analyzer.js';
import { runAmazonReport } from '../src/application/run-amazon-report.js';
import { compareProductHistory } from '../src/application/compare-product-history.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, 'fixtures', 'amazon');

const price = (currency, amount = 29.9) => ({
  key: 'price_observation', label: 'Price observation', state: 'AVAILABLE',
  value: { amount, currency }, unit: currency, evidenceIds: ['e1'],
});
const discount = (currency) => ({
  key: 'discount_relation', label: 'Discount vs list price', state: 'AVAILABLE',
  value: { discountPct: 25, price: 29.9, listPrice: 39.9, currency }, unit: 'percent', evidenceIds: ['e1', 'e2'],
});
const coherence = (currency) => ({
  key: 'price_list_price_coherence', label: 'Price vs list-price coherence', state: 'AVAILABLE',
  value: { priceAmount: 29.9, listPriceAmount: 39.9, difference: 10, currency, classification: 'list_above_price' },
  unit: currency, evidenceIds: ['e1', 'e2'],
});
const rating = { key: 'rating_quality', label: 'Rating', state: 'AVAILABLE', value: { rating: 4, tier: 'good' }, unit: 'stars' };

test('listingCurrencyMarketplace: canonical URL first, identity marketplace as fallback, never UNKNOWN', () => {
  assert.equal(listingCurrencyMarketplace({ canonicalUrl: 'https://amazon.com/dp/B0SAMPLE02' }), 'US');
  assert.equal(listingCurrencyMarketplace({ canonicalUrl: 'https://www.amazon.ca/dp/X', marketplace: 'US' }), 'CA');
  assert.equal(listingCurrencyMarketplace({ canonicalUrl: null, marketplace: 'US' }), 'US');
  assert.equal(listingCurrencyMarketplace({ canonicalUrl: null, marketplace: 'UNKNOWN' }), null);
  assert.equal(listingCurrencyMarketplace({ canonicalUrl: 'not a url' }), null);
  assert.equal(listingCurrencyMarketplace(), null);
});

test('stored "$" on a US listing reads as USD on every currency-bearing metric; non-currency units untouched', () => {
  const [p, d, c, r] = canonicalizeMetricCurrencies([price('$'), discount('$'), coherence('$'), rating], 'US');
  assert.deepEqual(p.value, { amount: 29.9, currency: 'USD' });
  assert.equal(p.unit, 'USD');
  assert.equal(d.value.currency, 'USD');
  assert.equal(d.unit, 'percent');
  assert.equal(c.value.currency, 'USD');
  assert.equal(c.unit, 'USD');
  assert.equal(r, rating);
});

test('stored currency that cannot be resolved without guessing is left exactly as stored', () => {
  for (const [currency, marketplace] of [['$', null], ['$', 'DE'], ['kr', 'US'], ['XYZ', 'US'], ['dollars', 'US']]) {
    const metric = price(currency);
    assert.equal(canonicalizeMetricCurrencies([metric], marketplace)[0], metric, `${currency} on ${marketplace}`);
  }
});

test('already-ISO, missing or malformed stored currency is returned as the same object', () => {
  const iso = price('USD');
  const missing = { ...price('USD'), value: { amount: 29.9 }, unit: null };
  const malformed = { ...price('USD'), value: { amount: 29.9, currency: 36 } };
  const unavailable = { key: 'price_observation', state: 'UNAVAILABLE', value: null, reason: 'no price' };
  const input = [iso, missing, malformed, unavailable, null];
  const out = canonicalizeMetricCurrencies(input, 'US');
  out.forEach((m, i) => assert.equal(m, input[i]));
  assert.equal(canonicalizeMetricCurrencies(undefined, 'US'), undefined);
});

test('withCanonicalStoredCurrency never mutates the stored row and returns it unchanged when nothing resolves', () => {
  const legacyJson = JSON.stringify([price('$'), rating]);
  const legacy = { id: 'a1', generated_at: '2026-10-03T03:40:00.000Z', metrics_json: legacyJson };
  const read = withCanonicalStoredCurrency(legacy, 'US');
  assert.notEqual(read, legacy);
  assert.equal(legacy.metrics_json, legacyJson);
  assert.equal(JSON.parse(read.metrics_json)[0].value.currency, 'USD');

  const iso = { id: 'a2', metrics_json: JSON.stringify([price('USD')]) };
  assert.equal(withCanonicalStoredCurrency(iso, 'US'), iso);
  const broken = { id: 'a3', metrics_json: '{not json' };
  assert.equal(withCanonicalStoredCurrency(broken, 'US'), broken);
  assert.equal(withCanonicalStoredCurrency(null, 'US'), null);
});

test('history: legacy "$" vs new "USD" compares on a US listing; on a CA listing it stays a currency change', () => {
  const pair = (marketplace) => {
    const [previous] = canonicalizeMetricCurrencies([price('$', 29.9)], marketplace);
    return compareAnalyses({
      previous: { analysisId: 'p', generatedAt: '2026-10-03T03:40:00.000Z', metrics: [previous] },
      current: { analysisId: 'c', generatedAt: '2026-10-03T03:54:00.000Z', metrics: [price('USD', 31.9)] },
    }).changes.find((c) => c.key === 'price_observation');
  };
  const us = pair('US');
  assert.notEqual(us.transition, 'incomparable');
  assert.equal(us.delta, 2);
  const ca = pair('CA'); // "$" there was CAD; a later explicit USD is a real switch
  assert.equal(ca.transition, 'incomparable');
  assert.match(ca.reason, /currency changed \(CAD -> USD\)/);
});

async function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-stored-currency-'));
  try {
    return await fn(join(dir, 'test.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const run = (file, dbPath) =>
  runAmazonReport({ input: 'B0FIXTURE1', fixturePath: join(FIXTURES, file), dbPath, requestSource: 'cli', apifyToken: null, eventSink: () => {} });

// Puts an analysis row back into the exact pre-c179a94 shape: the normalizer
// then copied the actor's "$" into the price metrics (and price evidence).
function makeLegacy(dbPath, analysisId) {
  const db = new DatabaseSync(dbPath);
  try {
    const row = db.prepare('SELECT metrics_json FROM analyses WHERE id = ?').get(analysisId);
    const legacy = JSON.parse(row.metrics_json).map((m) =>
      m?.value?.currency === 'USD' ? { ...m, value: { ...m.value, currency: '$' }, ...(m.unit === 'USD' ? { unit: '$' } : {}) } : m
    );
    db.prepare('UPDATE analyses SET metrics_json = ? WHERE id = ?').run(JSON.stringify(legacy), analysisId);
    return JSON.stringify(legacy);
  } finally {
    db.close();
  }
}

test('pipeline: a stored pre-fix "$" analysis and a fresh capture of the same price show no currency change anywhere', async () => {
  await withDb(async (db) => {
    const first = await run('raw-product-currency-symbol.json', db);
    const legacyJson = makeLegacy(db, first.analysisId);
    assert.match(legacyJson, /"currency":"\$"/);

    const second = await run('raw-product-currency-symbol.json', db);
    assert.equal(second.ok, true);
    assert.ok(second.report.changeSince, 'expected a diff against the legacy analysis');
    assert.doesNotMatch(JSON.stringify(second.report.changeSince), /currency changed|currency not recorded|currency \$/);

    const pricePoints = second.metricHistory.metrics.find((m) => m.key === 'price_observation');
    assert.ok(pricePoints, 'expected a price_observation series');
    assert.equal(pricePoints.unit, 'USD');
    assert.ok(pricePoints.points.every((p) => p.comparable), 'legacy point must stay comparable');

    const history = compareProductHistory({ listingId: second.listing.id, dbPath: db });
    assert.doesNotMatch(JSON.stringify(history), /currency changed|currency not recorded/);

    // Read-time only: the stored legacy row and the raw evidence are untouched.
    const check = new DatabaseSync(db, { readOnly: true });
    try {
      const stored = check.prepare('SELECT metrics_json FROM analyses ORDER BY generated_at ASC, rowid ASC LIMIT 1').get();
      assert.equal(stored.metrics_json, legacyJson);
      const raws = check.prepare("SELECT raw_value FROM evidence WHERE evidence_type = 'price'").all();
      assert.ok(raws.length >= 2);
      for (const r of raws) assert.deepEqual(JSON.parse(r.raw_value), { value: 34.9, currency: '$' });
    } finally {
      check.close();
    }
  });
});
