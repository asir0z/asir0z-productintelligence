// StorefrontFunnelObservation — provider-neutral first-party funnel evidence.
//
// Grain: PRODUCT_PERIOD_FUNNEL — one canonical product, one half-open period
// [periodStart, periodEnd), one source series, aggregate stage counts. It is
// NOT a customer, session event, order, user, or experiment unit: counts are
// source-defined aggregates, so sessions are not unique people and purchases
// are not unique customers or order revenue.
//
// Every measure is independently optional. A missing measure is UNKNOWN and
// stays absent; 0 is an observed zero. No universal funnel ordering
// (impressions >= views >= carts >= ...) is enforced or used to rewrite
// values — source definitions and attribution windows differ.
//
// No provider-specific, PII, or experiment/treatment fields are accepted.

export const STOREFRONT_FUNNEL_GRAIN = 'PRODUCT_PERIOD_FUNNEL';
export const STOREFRONT_FUNNEL_EVIDENCE_TYPE = 'storefront_funnel';
export const STOREFRONT_FUNNEL_SENSITIVITY = 'BUSINESS_INTERNAL';

// Canonical primitives. Each count's meaning is source-defined; the contract
// only fixes what is being counted, never that two sources count it alike.
//   impressions     source-defined product/listing exposure observations
//   sessions        source-defined aggregate sessions associated with the product
//   productViews    observed product/detail-page views
//   addToCart       observed add-to-cart events
//   checkoutStarts  observed checkout starts
//   purchases       observed completed purchases/conversions (a count, not revenue)
export const FUNNEL_MEASURES = Object.freeze(['impressions', 'sessions', 'productViews', 'addToCart', 'checkoutStarts', 'purchases']);

const IDENTITY_FIELDS = ['canonicalProductId', 'source', 'measurementDefinition', 'periodStart', 'periodEnd'];
const ALLOWED_FIELDS = new Set([...IDENTITY_FIELDS, ...FUNNEL_MEASURES]);
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export class StorefrontFunnelError extends Error {
  constructor(code, message, field = null) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

function fail(code, message, field = null) {
  throw new StorefrontFunnelError(code, message, field);
}

function instant(value, field) {
  if (typeof value !== 'string' || value === '') fail('MISSING_REQUIRED_FIELD', `${field} is required`, field);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) fail('INVALID_SOURCE_DATA', `${field} must be an ISO-8601 date or date-time`, field);
  return ms;
}

function label(value, field, required) {
  if (value === undefined || value === null) {
    if (required) fail('MISSING_REQUIRED_FIELD', `${field} is required`, field);
    return;
  }
  if (typeof value !== 'string' || !LABEL.test(value)) fail('INVALID_SOURCE_DATA', `${field} must be a 1-128 character label`, field);
}

// Throws StorefrontFunnelError; messages never echo record values.
export function validateStorefrontFunnelObservation(observation) {
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) {
    fail('INVALID_SOURCE_DATA', 'StorefrontFunnelObservation must be an object');
  }
  const unknown = Object.keys(observation).filter((k) => !ALLOWED_FIELDS.has(k));
  if (unknown.length > 0) fail('INVALID_SOURCE_DATA', `unsupported field(s): ${unknown.length} not in the canonical funnel schema`);

  label(observation.canonicalProductId, 'canonicalProductId', true);
  label(observation.source, 'source', true);
  // Optional source-declared definition/version of the counted events; part
  // of the series identity, so differing definitions are never merged.
  label(observation.measurementDefinition, 'measurementDefinition', false);

  const start = instant(observation.periodStart, 'periodStart');
  const end = instant(observation.periodEnd, 'periodEnd');
  if (start >= end) fail('INVALID_SOURCE_DATA', 'periodStart must strictly precede periodEnd', 'periodEnd');

  let measured = 0;
  for (const measure of FUNNEL_MEASURES) {
    const value = observation[measure];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0) {
      fail('INVALID_SOURCE_DATA', `${measure} must be a non-negative integer count`, measure);
    }
    measured++;
  }
  if (measured === 0) fail('MISSING_REQUIRED_FIELD', 'at least one funnel measure is required');
}

// Validated, normalized copy: periods as full ISO UTC strings, absent
// measures kept absent (never defaulted to 0).
export function createStorefrontFunnelObservation(input) {
  validateStorefrontFunnelObservation(input);
  const observation = {
    canonicalProductId: input.canonicalProductId,
    source: input.source,
    periodStart: new Date(Date.parse(input.periodStart)).toISOString(),
    periodEnd: new Date(Date.parse(input.periodEnd)).toISOString(),
  };
  if (input.measurementDefinition !== undefined && input.measurementDefinition !== null) {
    observation.measurementDefinition = input.measurementDefinition;
  }
  for (const measure of FUNNEL_MEASURES) {
    if (input[measure] !== undefined) observation[measure] = input[measure];
  }
  return Object.freeze(observation);
}

// Series identity: source + measurement definition. Two series are never
// assumed comparable — compatibility would need explicit evidence, which
// this contract does not yet model.
export function funnelSeriesKey(observation) {
  return `${observation.source}|${observation.measurementDefinition ?? ''}`;
}

function overlaps(a, b) {
  return Date.parse(a.periodStart) < Date.parse(b.periodEnd) && Date.parse(b.periodStart) < Date.parse(a.periodEnd);
}

function unavailable(code, message) {
  return { status: 'UNAVAILABLE', reasonCode: code, reason: `${code}: ${message}` };
}

// Aggregates one product's observations from ONE series. Counts are summed
// per measure; a measure missing from any period is UNAVAILABLE for the
// aggregate (PARTIAL_PERIOD_COVERAGE) rather than summed over fewer periods.
// Ratios are not computed here — see funnelRatio (ratio of sums).
export function aggregateStorefrontFunnelObservations(observations) {
  if (!Array.isArray(observations) || observations.length === 0) {
    return unavailable('NO_FUNNEL_EVIDENCE', 'no storefront funnel observations');
  }
  const products = new Set(observations.map((o) => o.canonicalProductId));
  if (products.size > 1) return unavailable('MULTIPLE_PRODUCTS', `${products.size} products; funnel aggregation is per product`);

  const series = new Map();
  for (const o of observations) {
    const key = funnelSeriesKey(o);
    if (!series.has(key)) series.set(key, []);
    series.get(key).push(o);
  }
  if (series.size > 1) {
    const sources = new Set(observations.map((o) => o.source));
    if (sources.size === 1) {
      return unavailable('INCOMPATIBLE_SOURCE_SEMANTICS', `one source declares ${series.size} measurement definitions; counts are not merged across definitions`);
    }
    return unavailable('MULTIPLE_FUNNEL_SOURCES', `${sources.size} funnel sources cover this product; their counts are not assumed comparable and are not summed`);
  }

  const ordered = [...observations].sort((a, b) => Date.parse(a.periodStart) - Date.parse(b.periodStart));
  for (let i = 1; i < ordered.length; i++) {
    if (overlaps(ordered[i - 1], ordered[i])) {
      return unavailable('OVERLAPPING_PERIODS', 'observations in this series overlap in time; counts would be double-counted');
    }
  }

  const measures = {};
  for (const measure of FUNNEL_MEASURES) {
    const observed = ordered.filter((o) => o[measure] !== undefined);
    if (observed.length === 0) {
      measures[measure] = { state: 'UNKNOWN', reasonCode: 'NOT_OBSERVED' };
    } else if (observed.length < ordered.length) {
      measures[measure] = { state: 'UNKNOWN', reasonCode: 'PARTIAL_PERIOD_COVERAGE', periodsObserved: observed.length };
    } else {
      measures[measure] = { state: 'OBSERVED', count: observed.reduce((s, o) => s + o[measure], 0) };
    }
  }

  return {
    status: 'AGGREGATED',
    grain: STOREFRONT_FUNNEL_GRAIN,
    canonicalProductId: ordered[0].canonicalProductId,
    source: ordered[0].source,
    measurementDefinition: ordered[0].measurementDefinition ?? null,
    periodStart: ordered[0].periodStart,
    periodEnd: ordered.reduce((max, o) => (Date.parse(o.periodEnd) > Date.parse(max) ? o.periodEnd : max), ordered[0].periodEnd),
    periodCount: ordered.length,
    contiguous: ordered.every((o, i) => i === 0 || Date.parse(ordered[i - 1].periodEnd) === Date.parse(o.periodStart)),
    measures,
  };
}

// Stage ratios with explicit numerator/denominator. No impression-based
// ratio: exposure semantics are too provider-dependent to pair with views.
// No generic "conversion_rate", engagement score, or preference lift.
export const FUNNEL_RATIOS = Object.freeze({
  view_to_cart_rate: Object.freeze({ numerator: 'addToCart', denominator: 'productViews' }),
  cart_to_checkout_rate: Object.freeze({ numerator: 'checkoutStarts', denominator: 'addToCart' }),
  checkout_to_purchase_rate: Object.freeze({ numerator: 'purchases', denominator: 'checkoutStarts' }),
  session_to_purchase_rate: Object.freeze({ numerator: 'purchases', denominator: 'sessions' }),
});

// Ratio of sums over an aggregated series — never an average of per-period
// ratios. rate is the exact fraction; rounding belongs to presentation.
export function funnelRatio(aggregate, ratioKey) {
  const def = FUNNEL_RATIOS[ratioKey];
  if (!def) throw new Error(`unknown funnel ratio: ${ratioKey}`);
  if (!aggregate || aggregate.status !== 'AGGREGATED') {
    return unavailable(aggregate?.reasonCode ?? 'NO_FUNNEL_EVIDENCE', aggregate?.reason ?? 'no aggregated funnel series');
  }
  const num = aggregate.measures[def.numerator];
  const den = aggregate.measures[def.denominator];
  if (den.state !== 'OBSERVED') return unavailable('MISSING_DENOMINATOR', `${def.denominator} is not observed for every period; not inferred`);
  if (num.state !== 'OBSERVED') return unavailable('MISSING_NUMERATOR', `${def.numerator} is not observed for every period; not inferred`);
  // No observed denominator events: the rate is undefined, not 0%.
  if (den.count === 0) return unavailable('ZERO_DENOMINATOR', `${def.denominator} observed as 0; the rate is undefined`);
  return {
    status: 'AVAILABLE',
    value: {
      rate: num.count / den.count,
      numerator: num.count,
      denominator: den.count,
      numeratorMeasure: def.numerator,
      denominatorMeasure: def.denominator,
    },
  };
}
