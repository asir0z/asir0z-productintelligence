export const CONNECTOR_ERROR_CODES = [
  'INVALID_INPUT',
  'UNSUPPORTED_MARKETPLACE',
  'ACQUISITION_FAILED',
  'PAYLOAD_INVALID',
  'PARTIAL_DATA',
  'RATE_LIMITED',
  'AUTH_REQUIRED',
  // Zero-spend real-product path: there is no locally cached capture and no
  // reusable already-completed provider run for this exact product, and
  // starting a new (billable) run was not authorized. This is an expected,
  // honest "no data yet" outcome — NOT an acquisition failure to retry and
  // NOT an auth problem to fix. See apify-source.js#fetch.
  'NO_REUSABLE_CAPTURE',
  // A reusable completed run holds this exact product, but it is older than
  // the capture TTL (or its age is unknown) and a new run was not authorized.
  // Stale data is never reported as current. See capture-freshness.js.
  'STALE_CAPTURE',
];

export class ConnectorError extends Error {
  constructor(code, message, details = {}) {
    if (!CONNECTOR_ERROR_CODES.includes(code)) {
      throw new Error(`Unknown ConnectorError code: ${code}`);
    }
    super(message);
    this.name = 'ConnectorError';
    this.code = code;
    this.details = details;
  }
}
