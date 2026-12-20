import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCurrencyCode } from '../src/connectors/amazon/currency.js';
import { normalizeAmazonPayload } from '../src/connectors/amazon/amazon-normalizer.js';
import { marketplaceForUrl } from '../src/connectors/amazon/amazon-input.js';
import { runAmazonReport } from '../src/application/run-amazon-report.js';
import { compareProductHistory } from '../src/application/compare-product-history.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, 'fixtures', 'amazon');

test('ISO 4217 codes pass through (trimmed, upper-cased); unknown 3-letter strings are not trusted', () => {
  assert.equal(normalizeCurrencyCode('USD'), 'USD');
  assert.equal(normalizeCurrencyCode(' usd '), 'USD');
  assert.equal(normalizeCurrencyCode('EUR', 'US'), 'EUR'); // an explicit code wins over the storefront
  assert.equal(normalizeCurrencyCode('XYZ'), null);
  assert.equal(normalizeCurrencyCode('DOLLARS'), null);
});

test('unambiguous symbols resolve anywhere', () => {
  for (const [symbol, iso] of [['€', 'EUR'], ['£', 'GBP'], ['₹', 'INR'], ['₺', 'TRY'], ['TL', 'TRY'], ['zł', 'PLN'],
    ['R$', 'BRL'], ['US$', 'USD'], ['C$', 'CAD'], ['CA$', 'CAD'], ['A$', 'AUD'], ['AU$', 'AUD'], ['S$', 'SGD'], ['MX$', 'MXN']]) {
    assert.equal(normalizeCurrencyCode(symbol, null), iso, symbol);
    assert.equal(normalizeCurrencyCode(symbol, 'US'), iso, `${symbol} on US`);
  }
});

test('"$" resolves only through a dollar storefront; no storefront or a contradicting one stays unresolved', () => {
  assert.equal(normalizeCurrencyCode('$', 'US'), 'USD');
  assert.equal(normalizeCurrencyCode('$', 'CA'), 'CAD');
  assert.equal(normalizeCurrencyCode('$', 'AU'), 'AUD');
  assert.equal(normalizeCurrencyCode('$', 'MX'), 'MXN');
  assert.equal(normalizeCurrencyCode('$', 'SG'), 'SGD');
  assert.equal(normalizeCurrencyCode('$', null), null);
  assert.equal(normalizeCurrencyCode('$', 'UNKNOWN'), null);
  assert.equal(normalizeCurrencyCode('$', 'DE'), null); // "$" on amazon.de is a contradiction, never guessed
  assert.equal(normalizeCurrencyCode(' $ ', 'US'), 'USD');
});

test('other shared symbols ("¥", "kr") also need the right storefront', () => {
  assert.equal(normalizeCurrencyCode('¥', 'JP'), 'JPY');
  assert.equal(normalizeCurrencyCode('￥', 'JP'), 'JPY');
  assert.equal(normalizeCurrencyCode('¥', null), null);
  assert.equal(normalizeCurrencyCode('kr', 'SE'), 'SEK');
  assert.equal(normalizeCurrencyCode('kr', 'US'), null);
});

test('non-string or empty currency is unresolved', () => {
  for (const value of [undefined, null, '', '   ', 36, {}, []]) assert.equal(normalizeCurrencyCode(value, 'US'), null);
});

test('marketplaceForUrl reads the storefront from a payload URL without throwing', () => {
  assert.equal(marketplaceForUrl('https://www.amazon.com/dp/B0SAMPLE02'), 'US');
  assert.equal(marketplaceForUrl('https://www.amazon.com.tr/dp/B0SAMPLE02'), 'TR');
  assert.equal(marketplaceForUrl('https://www.amazon.ca/dp/B0SAMPLE02'), 'CA');
  assert.equal(marketplaceForUrl('https://example.com/dp/B0SAMPLE02'), null);
  assert.equal(marketplaceForUrl('not a url'), null);
  assert.equal(marketplaceForUrl(null), null);
});

const identity = (marketplace) => ({ platform: 'amazon', asin: 'B0SAMPLE02', canonicalUrl: null, marketplace });
const evidenceOf = (normalized, type) => normalized.evidence.find((row) => row.evidenceType === type);

test('real actor shape: "$" on an amazon.com page becomes USD; the raw source value is kept verbatim', () => {
  // Same shape and values as the real 2026-10-03 B0SAMPLE02 capture.
  const raw = { asin: 'B0SAMPLE02', url: 'https://www.amazon.com/dp/B0SAMPLE02', price: { value: 29.9, currency: '$' }, listPrice: null };
  const normalized = normalizeAmazonPayload(raw, identity('US'));
  const price = evidenceOf(normalized, 'price');
  assert.deepEqual(price.normalizedValue, { amount: 29.9, currency: 'USD' });
  assert.deepEqual(price.rawValue, { value: 29.9, currency: '$' });
  assert.equal(evidenceOf(normalized, 'list_price'), undefined); // listPrice: null records no list_price row, as before
});

test('the scraped page URL is the primary storefront context, the requested identity the fallback', () => {
  const symbol = (url, marketplace) =>
    evidenceOf(normalizeAmazonPayload({ url, price: { value: 10, currency: '$' } }, identity(marketplace)), 'price').normalizedValue;
  assert.deepEqual(symbol('https://www.amazon.com/dp/X', 'UNKNOWN'), { amount: 10, currency: 'USD' }); // bare-ASIN request
  assert.deepEqual(symbol('https://www.amazon.ca/dp/X', 'US'), { amount: 10, currency: 'CAD' }); // the page wins
  assert.deepEqual(symbol(undefined, 'US'), { amount: 10, currency: 'USD' }); // no page URL: identity
  assert.equal(symbol(undefined, 'UNKNOWN'), null); // no context: never guessed
});

test('an unresolvable currency keeps the price raw-only (no amount without a currency)', () => {
  const normalized = normalizeAmazonPayload({ price: { value: 10, currency: '$' }, listPrice: { value: 12, currency: '$' } }, identity('UNKNOWN'));
  for (const type of ['price', 'list_price']) {
    const row = evidenceOf(normalized, type);
    assert.equal(row.normalizedValue, null, type);
    assert.equal(row.rawValue.currency, '$', type);
  }
});

test('ISO-coded payloads (fixtures, older actor builds) normalize exactly as before', () => {
  const raw = JSON.parse(readFileSync(join(FIXTURES, 'raw-product.json'), 'utf8'));
  const normalized = normalizeAmazonPayload(raw, identity('US'));
  assert.deepEqual(evidenceOf(normalized, 'price').normalizedValue, { amount: 34.9, currency: 'USD' });
  assert.deepEqual(evidenceOf(normalized, 'list_price').normalizedValue, { amount: 39.9, currency: 'USD' });
});

async function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-currency-'));
  try {
    return await fn(join(dir, 'test.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const run = (file, dbPath) =>
  runAmazonReport({ input: 'B0FIXTURE1', fixturePath: join(FIXTURES, file), dbPath, requestSource: 'cli', apifyToken: null, eventSink: () => {} });

const WALL_CLOCK = new Set(['observedAt', 'ageHours']);
const stable = (value) => JSON.stringify(value, (k, v) => (WALL_CLOCK.has(k) ? undefined : v));
const metricView = (r) => Object.fromEntries(r.metrics.map((m) => [m.key, [m.state, stable(m.value), m.unit ?? null]]));
const findingView = (r) => r.findings.map((f) => [f.findingType, f.severity, f.claim]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test('pipeline: a "$" capture yields the same metrics and findings as the ISO-coded capture', async () => {
  const symbolFixture = JSON.parse(readFileSync(join(FIXTURES, 'raw-product-currency-symbol.json'), 'utf8'));
  assert.equal(symbolFixture.price.currency, '$');
  const fromIso = await withDb((db) => run('raw-product.json', db));
  const fromSymbol = await withDb((db) => run('raw-product-currency-symbol.json', db));
  assert.equal(fromIso.ok && fromSymbol.ok, true);
  assert.deepEqual(metricView(fromSymbol.report), metricView(fromIso.report));
  assert.deepEqual(findingView(fromSymbol.report), findingView(fromIso.report));
  const price = fromSymbol.report.metrics.find((m) => m.key === 'price_observation');
  assert.deepEqual(price.value, { amount: 34.9, currency: 'USD' });
});

test('history: a "$" capture followed by an ISO "USD" capture is a real numeric price change, not a currency switch', async () => {
  await withDb(async (db) => {
    await run('raw-product-currency-symbol.json', db);
    const second = await run('raw-product-changed.json', db);
    const history = compareProductHistory({ listingId: second.listing.id, dbPath: db });
    const price = history.changes.find((c) => c.key === 'price_observation');
    assert.ok(price, 'expected a price_observation change');
    assert.equal(price.previous.value, 34.9);
    assert.equal(price.current.value, 37.9);
    assert.equal(typeof price.pctChange, 'number');
    assert.doesNotMatch(JSON.stringify(history), /currency changed/);
  });
});
