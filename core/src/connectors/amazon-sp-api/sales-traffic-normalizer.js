// Amazon SP-API GET_SALES_AND_TRAFFIC_REPORT -> canonical first-party records.
//
// Pure: no network, no persistence, no metrics. Amazon-specific semantics
// stop here; the output is the canonical record shape the existing import
// boundaries accept (operational: unitsSold; funnel: sessions, productViews,
// purchases). Official schema: amzn/selling-partner-api-models
// schemas/reports/sellerSalesAndTrafficReport.json (see
// docs/providers/amazon-sales-traffic.md).
//
// Mapping (salesAndTrafficByAsin rows, asinGranularity CHILD only):
//   salesByAsin.unitsOrdered      -> operational unitsSold
//   trafficByAsin.sessions        -> funnel sessions
//   trafficByAsin.pageViews       -> funnel productViews
//   salesByAsin.totalOrderItems   -> funnel purchases (order items, not units)
// Deliberately NOT mapped:
//   orderedProductSales  -> grossRevenue deferred: tax treatment unconfirmed
//                           (validated as money, never persisted)
//   every *Percentage field (precomputed rates; Lagrange derives its own)
//   every *B2B field, browser/mobileApp splits, buyBoxPercentage
//   salesAndTrafficByDate (account-level grain; incl. unitsRefunded/refundRate,
//                           which are refunds, not returns)
//   impressions, addToCart, checkoutStarts, returnUnits: not in this report,
//                           left absent (unknown), never zero.

export const AMAZON_PROVIDER = 'amazon-sp-api';
export const SALES_AND_TRAFFIC_REPORT_TYPE = 'GET_SALES_AND_TRAFFIC_REPORT';
export const SALES_AND_TRAFFIC_SCHEMA = 'sellerSalesAndTrafficReport';
// Versioned semantics of the funnel counts; a future Amazon measurement
// change becomes a new definition (a new series), never a silent stitch.
export const AMAZON_FUNNEL_MEASUREMENT_DEFINITION = 'amazon-sales-traffic:v1:child-asin:browser-and-app:order-items';

export const AMAZON_NORMALIZATION_ERROR_CODES = Object.freeze([
  'INVALID_PROVIDER_RESPONSE',
  'UNSUPPORTED_REPORT_GRAIN',
  'UNSUPPORTED_REPORT_PERIOD',
  'UNSUPPORTED_MARKETPLACE',
  'INVALID_MONEY',
  'IDENTITY_UNMAPPED',
]);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const OPAQUE_REF = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const MARKETPLACE_ID = /^[A-Z0-9]{8,20}$/;
const ASIN = /^[A-Z0-9]{10}$/;

class NormalizationError extends Error {
  constructor(code, message, rowRef = null, field = null) {
    super(message);
    this.code = code;
    this.rowRef = rowRef;
    this.field = field;
  }
}
const fail = (code, message, rowRef, field) => {
  throw new NormalizationError(code, message, rowRef, field);
};

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

// Source series identity for one seller account in one marketplace. The
// account reference is opaque (never a seller email, name, or token).
export function amazonSourceIdentity({ accountRef, marketplaceId }) {
  return {
    source: `${AMAZON_PROVIDER}.${accountRef}.${marketplaceId}`,
    sourceReference: `${AMAZON_PROVIDER}:${accountRef}:${marketplaceId}`,
  };
}

// Amazon dates are inclusive calendar dates (dataEndTime is the last day
// reported). Lagrange periods are half-open: [first day, day after last).
// MVP contract: one report per calendar month.
function monthPeriod(spec) {
  const { dataStartTime: start, dataEndTime: end } = spec;
  if (!DATE.test(start ?? '') || !DATE.test(end ?? '')) {
    fail('INVALID_PROVIDER_RESPONSE', 'reportSpecification dates must be YYYY-MM-DD', null, 'reportSpecification');
  }
  const startMs = Date.parse(`${start}T00:00:00.000Z`);
  const endMs = Date.parse(`${end}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    fail('INVALID_PROVIDER_RESPONSE', 'reportSpecification date range is invalid', null, 'reportSpecification');
  }
  const startDate = new Date(startMs);
  const nextMonth = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 1);
  const exclusiveEnd = endMs + 24 * 60 * 60 * 1000;
  if (startDate.getUTCDate() !== 1 || exclusiveEnd !== nextMonth) {
    fail('UNSUPPORTED_REPORT_PERIOD', 'the MVP accepts exactly one calendar month per report', null, 'reportSpecification');
  }
  return { periodStart: new Date(startMs).toISOString(), periodEnd: new Date(exclusiveEnd).toISOString() };
}

function validMoney(value) {
  return value && typeof value === 'object' && Number.isFinite(value.amount) && value.amount >= 0
    && typeof value.currencyCode === 'string' && CURRENCY.test(value.currencyCode);
}

function normalizeRow(row, index) {
  const rowRef = `salesAndTrafficByAsin[${index}]`;
  if (!row || typeof row !== 'object') fail('INVALID_PROVIDER_RESPONSE', 'row must be an object', rowRef);
  if (typeof row.parentAsin !== 'string') fail('INVALID_PROVIDER_RESPONSE', 'parentAsin is required', rowRef, 'parentAsin');
  // Parent-only rows are an aggregate grain; SKU rows would double-count a
  // child ASIN split across SKUs. Only child-ASIN rows map to a listing.
  if (row.childAsin === undefined) fail('UNSUPPORTED_REPORT_GRAIN', 'row has no childAsin (parent-level aggregate)', rowRef, 'childAsin');
  if (row.sku !== undefined) fail('UNSUPPORTED_REPORT_GRAIN', 'SKU-level rows are not supported', rowRef, 'sku');
  if (typeof row.childAsin !== 'string' || !ASIN.test(row.childAsin)) fail('INVALID_PROVIDER_RESPONSE', 'childAsin is malformed', rowRef, 'childAsin');

  const sales = row.salesByAsin;
  const traffic = row.trafficByAsin;
  if (!sales || typeof sales !== 'object') fail('INVALID_PROVIDER_RESPONSE', 'salesByAsin is required', rowRef, 'salesByAsin');
  if (!traffic || typeof traffic !== 'object') fail('INVALID_PROVIDER_RESPONSE', 'trafficByAsin is required', rowRef, 'trafficByAsin');
  // Required by the official schema: missing is a malformed document, never
  // a zero and never a silently unknown stage.
  for (const [obj, field] of [[sales, 'unitsOrdered'], [sales, 'totalOrderItems'], [traffic, 'sessions'], [traffic, 'pageViews']]) {
    if (!isCount(obj[field])) fail('INVALID_PROVIDER_RESPONSE', `${field} must be a non-negative integer`, rowRef, field);
  }
  if (!validMoney(sales.orderedProductSales)) fail('INVALID_MONEY', 'orderedProductSales must be { amount >= 0, currencyCode ISO-4217 }', rowRef, 'orderedProductSales');

  return {
    childAsin: row.childAsin,
    parentAsin: row.parentAsin,
    rowRef,
    unitsSold: sales.unitsOrdered,
    sessions: traffic.sessions,
    productViews: traffic.pageViews,
    purchases: sales.totalOrderItems,
    currency: sales.orderedProductSales.currencyCode,
  };
}

// document: the parsed report JSON. metadata: { accountRef, marketplaceId,
// reportId, reportDocumentId, documentSha256, fetchedAt }.
// Returns { ok: true, ... } or { ok: false, errors: [{ code, message, rowRef, field }] }.
// Messages never echo provider values.
export function normalizeAmazonSalesAndTrafficReport(document, metadata = {}) {
  try {
    const { accountRef, marketplaceId, reportId = null, reportDocumentId = null, documentSha256 = null, fetchedAt = null } = metadata;
    if (typeof accountRef !== 'string' || !OPAQUE_REF.test(accountRef)) fail('INVALID_PROVIDER_RESPONSE', 'metadata.accountRef must be an opaque reference', null, 'accountRef');
    if (typeof marketplaceId !== 'string' || !MARKETPLACE_ID.test(marketplaceId)) fail('UNSUPPORTED_MARKETPLACE', 'metadata.marketplaceId is malformed', null, 'marketplaceId');
    if (!document || typeof document !== 'object' || Array.isArray(document)) fail('INVALID_PROVIDER_RESPONSE', 'report document must be an object');
    const spec = document.reportSpecification;
    if (!spec || typeof spec !== 'object') fail('INVALID_PROVIDER_RESPONSE', 'reportSpecification is required', null, 'reportSpecification');
    if (spec.reportType !== SALES_AND_TRAFFIC_REPORT_TYPE) fail('INVALID_PROVIDER_RESPONSE', 'reportType must be GET_SALES_AND_TRAFFIC_REPORT', null, 'reportType');
    if ((spec.reportOptions?.asinGranularity ?? 'PARENT') !== 'CHILD') fail('UNSUPPORTED_REPORT_GRAIN', 'asinGranularity must be CHILD', null, 'asinGranularity');
    if (!Array.isArray(spec.marketplaceIds) || spec.marketplaceIds.length !== 1 || spec.marketplaceIds[0] !== marketplaceId) {
      fail('UNSUPPORTED_MARKETPLACE', 'report must cover exactly the requested marketplace', null, 'marketplaceIds');
    }
    if (!Array.isArray(document.salesAndTrafficByAsin)) fail('INVALID_PROVIDER_RESPONSE', 'salesAndTrafficByAsin must be an array', null, 'salesAndTrafficByAsin');
    if (!Array.isArray(document.salesAndTrafficByDate)) fail('INVALID_PROVIDER_RESPONSE', 'salesAndTrafficByDate must be an array', null, 'salesAndTrafficByDate');
    if (document.salesAndTrafficByAsin.length === 0) fail('INVALID_PROVIDER_RESPONSE', 'report contains no ASIN rows', null, 'salesAndTrafficByAsin');

    const period = monthPeriod(spec);
    const rows = document.salesAndTrafficByAsin.map(normalizeRow);
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.childAsin)) fail('INVALID_PROVIDER_RESPONSE', 'duplicate childAsin row', r.rowRef, 'childAsin');
      seen.add(r.childAsin);
    }
    // Money is validated even though grossRevenue is not mapped yet: one
    // report must carry one currency.
    if (new Set(rows.map((r) => r.currency)).size > 1) fail('INVALID_MONEY', 'report mixes currencies', null, 'orderedProductSales');

    const provenanceOf = (r) => ({
      provider: AMAZON_PROVIDER,
      reportType: SALES_AND_TRAFFIC_REPORT_TYPE,
      schema: SALES_AND_TRAFFIC_SCHEMA,
      reportId,
      reportDocumentId,
      documentSha256,
      marketplaceId,
      accountRef,
      childAsin: r.childAsin,
      parentAsin: r.parentAsin,
      reportRow: r.rowRef,
      fetchedAt,
    });
    return {
      ok: true,
      marketplaceId,
      ...amazonSourceIdentity({ accountRef, marketplaceId }),
      period,
      rows: rows.map((r) => ({ childAsin: r.childAsin, rowRef: r.rowRef })),
      operational: rows.map((r) => ({ externalProductId: r.childAsin, ...period, unitsSold: r.unitsSold })),
      funnel: rows.map((r) => ({
        externalProductId: r.childAsin,
        ...period,
        measurementDefinition: AMAZON_FUNNEL_MEASUREMENT_DEFINITION,
        sessions: r.sessions,
        productViews: r.productViews,
        purchases: r.purchases,
      })),
      provenance: rows.map(provenanceOf),
    };
  } catch (err) {
    if (err instanceof NormalizationError) {
      return { ok: false, errors: [{ code: err.code, message: err.message, rowRef: err.rowRef, field: err.field }] };
    }
    return { ok: false, errors: [{ code: 'INVALID_PROVIDER_RESPONSE', message: 'report document could not be normalized', rowRef: null, field: null }] };
  }
}
