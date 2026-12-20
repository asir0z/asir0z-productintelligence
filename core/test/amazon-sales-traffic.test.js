import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

import {
  AMAZON_FUNNEL_MEASUREMENT_DEFINITION,
  normalizeAmazonSalesAndTrafficReport,
} from '../src/connectors/amazon-sp-api/sales-traffic-normalizer.js';
import { createExplicitAmazonIdentityResolver, importAmazonSalesAndTraffic } from '../src/application/import-amazon-sales-traffic.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { getAllMetricDefinitions } from '../src/domain/metric-registry.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures', 'amazon-sp-api');
const US = 'ATVPDKIKX0DER';
const UK = 'A1F83G8C2ARO7P';
const load = (name) => {
  const text = readFileSync(join(FIX, name), 'utf8');
  return { doc: JSON.parse(text), sha: createHash('sha256').update(text).digest('hex') };
};
const meta = (marketplaceId = US, extra = {}) => ({
  accountRef: 'acct-opaque-7', marketplaceId, reportId: '50001019999', reportDocumentId: 'amzn1.tortuga.4.na.doc-fixture',
  documentSha256: 'f'.repeat(64), fetchedAt: '2026-02-03T08:00:00.000Z', ...extra,
});
const clone = (o) => JSON.parse(JSON.stringify(o));
const code = (result) => (result.ok === false ? result.errors[0].code : result.error);

// ------------------------------------------------------------------ normalizer

test('exact field mapping: sessions, pageViews->productViews, totalOrderItems->purchases, unitsOrdered->unitsSold', () => {
  const r = normalizeAmazonSalesAndTrafficReport(load('sales-traffic-2026-01-us.json').doc, meta());
  assert.equal(r.ok, true);
  const fixture = r.funnel.find((o) => o.externalProductId === 'B0FIXTURE1');
  assert.deepEqual(fixture, {
    externalProductId: 'B0FIXTURE1',
    periodStart: '2026-01-01T00:00:00.000Z',
    periodEnd: '2026-02-01T00:00:00.000Z',
    measurementDefinition: AMAZON_FUNNEL_MEASUREMENT_DEFINITION,
    sessions: 1500,
    productViews: 2100,
    purchases: 100,
  });
  // UNITS != ORDER ITEMS: 120 units across 100 order items, kept apart.
  assert.deepEqual(r.operational.find((o) => o.externalProductId === 'B0FIXTURE1'), {
    externalProductId: 'B0FIXTURE1', periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-02-01T00:00:00.000Z', unitsSold: 120,
  });
});

test('nothing else crosses the boundary: no grossRevenue, returnUnits, percentages, B2B, or unknown funnel stages', () => {
  const r = normalizeAmazonSalesAndTrafficReport(load('sales-traffic-2026-01-us.json').doc, meta());
  for (const o of r.operational) assert.deepEqual(Object.keys(o).sort(), ['externalProductId', 'periodEnd', 'periodStart', 'unitsSold']);
  for (const o of r.funnel) {
    assert.deepEqual(Object.keys(o).sort(), ['externalProductId', 'measurementDefinition', 'periodEnd', 'periodStart', 'productViews', 'purchases', 'sessions']);
  }
  const all = JSON.stringify({ operational: r.operational, funnel: r.funnel });
  for (const leak of ['Percentage', 'B2B', 'unitsRefunded', 'refundRate', 'buyBox', 'browserSessions', 'mobileAppSessions', 'orderedProductSales', 'impressions', 'addToCart', 'checkoutStarts', 'returnUnits']) {
    assert.ok(!all.includes(leak), `${leak} does not cross the boundary`);
  }
  // B2B counts are present and nonzero in the fixture, and are not added in.
  const doc = load('sales-traffic-2026-01-us.json').doc;
  assert.equal(doc.salesAndTrafficByAsin[0].trafficByAsin.sessionsB2B, 50);
  assert.equal(r.funnel[0].sessions, doc.salesAndTrafficByAsin[0].trafficByAsin.sessions);
});

test('period: inclusive Amazon month -> exact half-open Lagrange month (Jan, and 28-day Feb)', () => {
  const jan = normalizeAmazonSalesAndTrafficReport(load('sales-traffic-2026-01-us.json').doc, meta());
  assert.deepEqual(jan.period, { periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-02-01T00:00:00.000Z' });
  const feb = normalizeAmazonSalesAndTrafficReport(load('sales-traffic-2026-02-us-zero.json').doc, meta());
  assert.deepEqual(feb.period, { periodStart: '2026-02-01T00:00:00.000Z', periodEnd: '2026-03-01T00:00:00.000Z' });
  const doc = load('sales-traffic-2026-01-us.json').doc;
  for (const [start, end] of [['2026-01-01', '2026-01-30'], ['2026-01-02', '2026-01-31'], ['2026-01-01', '2026-02-01'], ['2026-01-01', '2026-02-28']]) {
    const d = clone(doc);
    d.reportSpecification.dataStartTime = start;
    d.reportSpecification.dataEndTime = end;
    assert.equal(code(normalizeAmazonSalesAndTrafficReport(d, meta())), 'UNSUPPORTED_REPORT_PERIOD', `${start}..${end}`);
  }
});

test('grain: CHILD only; parent-level and SKU-level rows are unsupported', () => {
  const doc = load('sales-traffic-2026-01-us.json').doc;
  const parentReport = clone(doc);
  parentReport.reportSpecification.reportOptions.asinGranularity = 'PARENT';
  assert.equal(code(normalizeAmazonSalesAndTrafficReport(parentReport, meta())), 'UNSUPPORTED_REPORT_GRAIN');
  const defaultGrain = clone(doc);
  delete defaultGrain.reportSpecification.reportOptions.asinGranularity;
  assert.equal(code(normalizeAmazonSalesAndTrafficReport(defaultGrain, meta())), 'UNSUPPORTED_REPORT_GRAIN', 'schema default is PARENT');
  const parentRow = clone(doc);
  delete parentRow.salesAndTrafficByAsin[1].childAsin;
  const r = normalizeAmazonSalesAndTrafficReport(parentRow, meta());
  assert.equal(code(r), 'UNSUPPORTED_REPORT_GRAIN');
  assert.equal(r.errors[0].rowRef, 'salesAndTrafficByAsin[1]');
  const skuRow = clone(doc);
  skuRow.salesAndTrafficByAsin[0].sku = 'SELLER-SKU-9';
  assert.equal(code(normalizeAmazonSalesAndTrafficReport(skuRow, meta())), 'UNSUPPORTED_REPORT_GRAIN');
});

test('malformed provider response and money are rejected with coded errors that never echo values', () => {
  const doc = load('sales-traffic-2026-01-us.json').doc;
  const cases = [
    [(d) => { d.salesAndTrafficByAsin[0].salesByAsin.orderedProductSales = { amount: -1, currencyCode: 'USD' }; }, 'INVALID_MONEY'],
    [(d) => { d.salesAndTrafficByAsin[0].salesByAsin.orderedProductSales = { amount: 10, currencyCode: 'usd' }; }, 'INVALID_MONEY'],
    [(d) => { d.salesAndTrafficByAsin[1].salesByAsin.orderedProductSales.currencyCode = 'EUR'; }, 'INVALID_MONEY'],
    [(d) => { delete d.salesAndTrafficByAsin[0].trafficByAsin.sessions; }, 'INVALID_PROVIDER_RESPONSE'],
    [(d) => { d.salesAndTrafficByAsin[0].salesByAsin.totalOrderItems = 99.5; }, 'INVALID_PROVIDER_RESPONSE'],
    [(d) => { d.salesAndTrafficByAsin[0].trafficByAsin.pageViews = '2100'; }, 'INVALID_PROVIDER_RESPONSE'],
    [(d) => { d.salesAndTrafficByAsin[1].childAsin = 'B0FIXTURE1'; }, 'INVALID_PROVIDER_RESPONSE'],
    [(d) => { d.reportSpecification.reportType = 'GET_FLAT_FILE_OPEN_LISTINGS_DATA'; }, 'INVALID_PROVIDER_RESPONSE'],
    [(d) => { d.reportSpecification.marketplaceIds = [UK]; }, 'UNSUPPORTED_MARKETPLACE'],
    [(d) => { d.salesAndTrafficByAsin = []; }, 'INVALID_PROVIDER_RESPONSE'],
    [(d) => { delete d.salesAndTrafficByDate; }, 'INVALID_PROVIDER_RESPONSE'],
  ];
  for (const [mutate, expected] of cases) {
    const d = clone(doc);
    mutate(d);
    const r = normalizeAmazonSalesAndTrafficReport(d, meta());
    assert.equal(code(r), expected, mutate.toString());
    assert.ok(!JSON.stringify(r).includes('2100') && !JSON.stringify(r).includes('99.5'));
  }
  assert.equal(code(normalizeAmazonSalesAndTrafficReport(null, meta())), 'INVALID_PROVIDER_RESPONSE');
  assert.equal(code(normalizeAmazonSalesAndTrafficReport(doc, meta(US, { accountRef: 'seller@example.com' }))), 'INVALID_PROVIDER_RESPONSE', 'account ref must be opaque');
});

test('provenance is traceable and secret-free; source identity is per account and marketplace', () => {
  const r = normalizeAmazonSalesAndTrafficReport(load('sales-traffic-2026-01-us.json').doc, meta());
  assert.equal(r.source, 'amazon-sp-api.acct-opaque-7.ATVPDKIKX0DER');
  assert.equal(r.sourceReference, 'amazon-sp-api:acct-opaque-7:ATVPDKIKX0DER');
  assert.deepEqual(r.provenance[0], {
    provider: 'amazon-sp-api', reportType: 'GET_SALES_AND_TRAFFIC_REPORT', schema: 'sellerSalesAndTrafficReport',
    reportId: '50001019999', reportDocumentId: 'amzn1.tortuga.4.na.doc-fixture', documentSha256: 'f'.repeat(64),
    marketplaceId: US, accountRef: 'acct-opaque-7', childAsin: 'B0FIXTURE1', parentAsin: 'B0FIXPARNT', reportRow: 'salesAndTrafficByAsin[0]',
    fetchedAt: '2026-02-03T08:00:00.000Z',
  });
  // The measurement definition is semantic and stable, not volatile.
  assert.ok(!AMAZON_FUNNEL_MEASUREMENT_DEFINITION.includes('50001019999'));
});

test('no provider-specific metric keys exist in the canonical registry', () => {
  for (const def of getAllMetricDefinitions()) assert.ok(!/amazon|unit_session|b2b/i.test(def.key), def.key);
});

// ----------------------------------------------------------------- persistence

function setup() {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'T' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
  const account = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const listing = (externalId) => repo.upsertListing({
    channelAccountId: account.id, canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: externalId }).id, platform: 'amazon', externalId,
  });
  const us = listing('B0FIXTURE1');
  const sibling = listing('B0SIBLING2');
  const ukListing = listing('UK-B0FIXTURE1');
  const resolver = (mapping) => createExplicitAmazonIdentityResolver({ repo, channelAccountId: account.id, mapping });
  const fullMapping = { [`${US}:B0FIXTURE1`]: 'B0FIXTURE1', [`${US}:B0SIBLING2`]: 'B0SIBLING2', [`${UK}:B0FIXTURE1`]: 'UK-B0FIXTURE1' };
  const rows = (l, type) => repo.getEvidenceByListing(l.id, { evidenceType: type });
  return { db, repo, us, sibling, ukListing, resolver, fullMapping, rows };
}

test('persists canonical BUSINESS_INTERNAL rows through the existing boundaries with provider provenance', () => {
  const { db, repo, us, resolver, fullMapping, rows } = setup();
  const { doc, sha } = load('sales-traffic-2026-01-us.json');
  const result = importAmazonSalesAndTraffic(doc, meta(US, { documentSha256: sha }), { db, repo, identityResolver: resolver(fullMapping) });
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.batchStatus, 'IMPORTED');
  assert.equal(result.telemetry.operational.recordsImported, 2);
  assert.equal(result.telemetry.funnel.recordsImported, 2);
  assert.equal(result.telemetry.providerCalls, 0);
  const [op] = rows(us, 'operational_sales');
  const [fn] = rows(us, 'storefront_funnel');
  for (const row of [op, fn]) {
    assert.equal(row.sensitivity, 'BUSINESS_INTERNAL');
    assert.equal(row.source_type, 'official_api');
    assert.equal(row.source_reference, 'amazon-sp-api:acct-opaque-7:ATVPDKIKX0DER');
    assert.equal(row.captured_at, '2026-02-03T08:00:00.000Z');
    const raw = JSON.parse(row.raw_value);
    assert.equal(raw.provider, 'amazon-sp-api');
    assert.equal(raw.reportId, '50001019999');
    assert.equal(raw.documentSha256, sha);
    assert.equal(raw.childAsin, 'B0FIXTURE1');
    assert.equal(raw.canonicalListingId, us.id);
    assert.equal(raw.sourceFile, null, 'no file path');
    assert.ok(!/token|refresh|secret|email|buyer|orderId|amazon-order/i.test(row.raw_value));
  }
  assert.equal(JSON.parse(fn.normalized_value).source, 'amazon-sp-api.acct-opaque-7.ATVPDKIKX0DER');
  assert.ok(!('grossRevenue' in JSON.parse(op.normalized_value)));
  assert.ok(!('returnUnits' in JSON.parse(op.normalized_value)));
  // No raw report document is stored anywhere.
  const all = JSON.stringify(repo.getEvidenceByListing(us.id));
  // (provenance cites the row as 'salesAndTrafficByAsin[i]'; report bodies never appear)
  for (const body of ['salesByAsin', 'trafficByAsin', 'reportSpecification', 'unitSessionPercentage', 'salesAndTrafficByDate']) assert.ok(!all.includes(body), body);
});

test('derived metrics: only what the evidence supports, via existing analyzers', () => {
  const { db, repo, us, resolver, fullMapping } = setup();
  importAmazonSalesAndTraffic(load('sales-traffic-2026-01-us.json').doc, meta(), { db, repo, identityResolver: resolver(fullMapping) });
  const metrics = analyzeListingSnapshot({ evidence: repo.getEvidenceByListing(us.id) }).metrics;
  const m = (k) => metrics.find((x) => x.key === k);
  assert.deepEqual(m('units_sold').value, { count: 120 });
  assert.equal(m('purchase_count').value.count, 100);
  assert.equal(m('storefront_sessions').value.count, 1500);
  assert.equal(m('product_view_count').value.count, 2100);
  // Lagrange's own rate: purchases / sessions = 100/1500, not Amazon's 42% or units/sessions.
  assert.equal(m('session_to_purchase_rate').value.rate, 100 / 1500);
  assert.notEqual(m('session_to_purchase_rate').value.rate, 0.42);
  assert.notEqual(m('session_to_purchase_rate').value.rate, 120 / 1500);
  for (const k of ['gross_revenue', 'return_rate', 'storefront_impressions', 'add_to_cart_count', 'checkout_start_count', 'view_to_cart_rate', 'cart_to_checkout_rate', 'checkout_to_purchase_rate']) {
    assert.equal(m(k).state, 'UNAVAILABLE', k);
    assert.ok(m(k).reason, `${k} has a coded reason`);
  }
  assert.match(m('view_to_cart_rate').reason, /^MISSING_NUMERATOR/);
  assert.match(m('checkout_to_purchase_rate').reason, /^MISSING_DENOMINATOR/);
});

test('zero activity month: observed zeros, ZERO_DENOMINATOR rate, not unknown', () => {
  const { db, repo, us, resolver, fullMapping } = setup();
  assert.equal(importAmazonSalesAndTraffic(load('sales-traffic-2026-02-us-zero.json').doc, meta(), { db, repo, identityResolver: resolver(fullMapping) }).status, 'SUCCESS');
  const metrics = analyzeListingSnapshot({ evidence: repo.getEvidenceByListing(us.id) }).metrics;
  const m = (k) => metrics.find((x) => x.key === k);
  assert.deepEqual(m('units_sold').value, { count: 0 });
  assert.equal(m('storefront_sessions').value.count, 0);
  assert.equal(m('purchase_count').value.count, 0);
  assert.match(m('session_to_purchase_rate').reason, /^ZERO_DENOMINATOR/);
});

test('unmapped child ASIN rejects the whole document; nothing persists', () => {
  const { db, repo, us, sibling, resolver, rows } = setup();
  const result = importAmazonSalesAndTraffic(load('sales-traffic-2026-01-us.json').doc, meta(), { db, repo, identityResolver: resolver({ [`${US}:B0FIXTURE1`]: 'B0FIXTURE1' }) });
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.error, 'IDENTITY_UNMAPPED');
  assert.equal(result.errors[0].rowRef, 'salesAndTrafficByAsin[1]');
  for (const l of [us, sibling]) for (const t of ['operational_sales', 'storefront_funnel']) assert.equal(rows(l, t).length, 0);
});

test('marketplace is part of identity: the same ASIN in UK never resolves via the US mapping', () => {
  const { db, repo, us, ukListing, resolver, fullMapping, rows } = setup();
  const usOnly = resolver({ [`${US}:B0FIXTURE1`]: 'B0FIXTURE1' });
  const uk = load('sales-traffic-2026-01-uk.json').doc;
  assert.equal(importAmazonSalesAndTraffic(uk, meta(UK), { db, repo, identityResolver: usOnly }).error, 'IDENTITY_UNMAPPED');
  assert.equal(importAmazonSalesAndTraffic(uk, meta(UK), { db, repo, identityResolver: resolver(fullMapping) }).status, 'SUCCESS');
  assert.equal(rows(ukListing, 'storefront_funnel').length, 1);
  assert.equal(rows(us, 'storefront_funnel').length, 0, 'UK evidence never lands on the US listing');
  assert.equal(rows(ukListing, 'storefront_funnel')[0].source_reference, 'amazon-sp-api:acct-opaque-7:A1F83G8C2ARO7P');
  // A report whose marketplace differs from the requested one is rejected.
  assert.equal(importAmazonSalesAndTraffic(uk, meta(US), { db, repo, identityResolver: resolver(fullMapping) }).error, 'UNSUPPORTED_MARKETPLACE');
});

test('exact repeat is a NOOP; a changed value for the same period is a conflict (revisions deferred)', () => {
  const { db, repo, us, resolver, fullMapping, rows } = setup();
  const doc = load('sales-traffic-2026-01-us.json').doc;
  const opts = { db, repo, identityResolver: resolver(fullMapping) };
  assert.equal(importAmazonSalesAndTraffic(doc, meta(), opts).batchStatus, 'IMPORTED');
  const again = importAmazonSalesAndTraffic(doc, meta(US, { reportId: '50001020000', fetchedAt: '2026-02-04T08:00:00.000Z' }), opts);
  assert.equal(again.status, 'SUCCESS');
  assert.equal(again.batchStatus, 'NOOP');
  assert.equal(again.telemetry.operational.recordsSkippedIdempotent, 2);
  assert.equal(again.telemetry.funnel.recordsSkippedIdempotent, 2);
  const revised = clone(doc);
  revised.salesAndTrafficByAsin[0].trafficByAsin.sessions = 1510;
  const conflict = importAmazonSalesAndTraffic(revised, meta(), opts);
  assert.equal(conflict.error, 'CONFLICTING_OBSERVATION');
  assert.equal(rows(us, 'operational_sales').length, 1, 'atomic: the operational part was rolled back too');
  assert.equal(rows(us, 'storefront_funnel').length, 1);
});

test('atomic across families: a funnel-side rejection rolls back the operational rows of the same document', () => {
  const { db, repo, us, resolver, fullMapping, rows } = setup();
  const opts = { db, repo, identityResolver: resolver(fullMapping) };
  const doc = load('sales-traffic-2026-01-us.json').doc;
  importAmazonSalesAndTraffic(doc, meta(), opts);
  // Feb document whose funnel conflicts nowhere, but a pre-existing local
  // funnel row of the SAME source with another definition makes funnel reject.
  const feb = load('sales-traffic-2026-02-us-zero.json').doc;
  repo.recordEvidence({
    listingId: us.id, evidenceType: 'storefront_funnel', sourceType: 'official_api', sourceReference: 'amazon-sp-api:acct-opaque-7:ATVPDKIKX0DER',
    normalizedValue: JSON.stringify({ canonicalProductId: us.id, source: 'amazon-sp-api.acct-opaque-7.ATVPDKIKX0DER', measurementDefinition: 'other-def', periodStart: '2025-12-01T00:00:00.000Z', periodEnd: '2026-01-01T00:00:00.000Z', sessions: 1 }),
    sensitivity: 'BUSINESS_INTERNAL',
  });
  const opBefore = rows(us, 'operational_sales').length;
  const result = importAmazonSalesAndTraffic(feb, meta(), opts);
  assert.equal(result.error, 'INCOMPATIBLE_SOURCE_SEMANTICS');
  assert.equal(rows(us, 'operational_sales').length, opBefore, 'no partial persistence');
});
