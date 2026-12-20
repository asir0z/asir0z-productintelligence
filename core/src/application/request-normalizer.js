import { ConnectorError } from '../connectors/errors.js';

// O1 G2: maxReviews is validated here, at the edge, before any acquisition
// or provider work. Absent -> 5. Otherwise it must already be a JSON integer
// in 1..20: no clamping and no coercion ("5", 5.5, null, true -> 400).
export const DEFAULT_MAX_REVIEWS = 5;
export const MIN_MAX_REVIEWS = 1;
export const MAX_MAX_REVIEWS = 20;

// Normalizes every field-name shape the legacy n8n wrappers currently send
// (or are documented to send — see root README's "Web report webhook"
// section) into the one canonical request the execution boundary
// (run-amazon-report.js) expects. This is what keeps Telegram/Web wrapper
// field-name differences out of the core — they normalize at the edge, once,
// here — rather than each wrapper reimplementing its own parsing.
//
// Accepted input fields, in priority order: input, product_url, amazon_url,
// product_id, asin. (product_url/product_id are the Web wrapper's preferred
// contract; amazon_url/asin are the Telegram wrapper's and the Web
// wrapper's documented "transition period" legacy fields — see root
// README's Web report webhook section.)
export function normalizeAmazonReportRequest(body = {}) {
  if (!body || typeof body !== 'object') {
    throw new ConnectorError('INVALID_INPUT', 'request body must be an object', {});
  }

  const input = firstNonEmptyString([body.input, body.product_url, body.amazon_url, body.product_id, body.asin]);
  if (!input) {
    throw new ConnectorError(
      'INVALID_INPUT',
      'request must include one of: input, product_url, amazon_url, product_id, asin',
      { receivedKeys: Object.keys(body) }
    );
  }

  const maxReviews = normalizeMaxReviews(body);

  return {
    input,
    maxReviews,
    requestId: typeof body.requestId === 'string' ? body.requestId : null,
    brandContext: firstNonEmptyString([body.brand_context, body.brandContext]) ?? '',
  };
}

// POST /v1/amazon/compare request shape — a brand-new endpoint (no legacy
// n8n wrapper to accommodate), so this intentionally accepts only one field
// name: `inputs`, an array of >=2 ASIN/URL strings.
export function normalizeAmazonCompareRequest(body = {}) {
  if (!body || typeof body !== 'object') {
    throw new ConnectorError('INVALID_INPUT', 'request body must be an object', {});
  }
  const inputs = Array.isArray(body.inputs) ? body.inputs.filter((v) => typeof v === 'string' && v.trim() !== '') : [];
  if (inputs.length < 2) {
    throw new ConnectorError('INVALID_INPUT', 'request must include an "inputs" array of at least 2 ASIN/URL strings', {
      receivedCount: inputs.length,
    });
  }

  const maxReviews = normalizeMaxReviews(body);

  return {
    inputs: inputs.map((v) => v.trim()),
    maxReviews,
    requestId: typeof body.requestId === 'string' ? body.requestId : null,
  };
}

// POST /v1/amazon/decision request shape — a single subject (same accepted
// field names as normalizeAmazonReportRequest) plus an optional
// `competitorInputs` array for Competitor Intelligence input.
export function normalizeAmazonDecisionRequest(body = {}) {
  const base = normalizeAmazonReportRequest(body);
  const competitorInputs = Array.isArray(body.competitorInputs)
    ? body.competitorInputs.filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())
    : [];
  return { ...base, competitorInputs };
}

function normalizeMaxReviews(body) {
  const field = body.maxReviews !== undefined ? 'maxReviews' : body.max_reviews !== undefined ? 'max_reviews' : null;
  if (!field) return DEFAULT_MAX_REVIEWS;
  const value = body[field];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_MAX_REVIEWS || value > MAX_MAX_REVIEWS) {
    throw new ConnectorError(
      'INVALID_INPUT',
      `${field} must be an integer from ${MIN_MAX_REVIEWS} to ${MAX_MAX_REVIEWS}`,
      { field, receivedType: value === null ? 'null' : typeof value }
    );
  }
  return value;
}

function firstNonEmptyString(values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}
