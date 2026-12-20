// Amazon SP-API configuration boundary (Phase 5 / Step 3). No network.
//
// SECRET values (clientId, clientSecret, refreshToken) come only from the
// environment and live inside an AmazonSpApiCredentials object that never
// serializes or inspects them. NON-SECRET values (accountRef, marketplaceId,
// region/endpoint) are plain data. Validation reports FIELD NAMES only —
// never values. See docs/providers/amazon-auth.md.
import { inspect } from 'node:util';

export const AMAZON_SP_API_ENV = Object.freeze({
  clientId: 'LAGRANGE_AMAZON_SP_API_CLIENT_ID',
  clientSecret: 'LAGRANGE_AMAZON_SP_API_CLIENT_SECRET',
  refreshToken: 'LAGRANGE_AMAZON_SP_API_REFRESH_TOKEN',
  accountRef: 'LAGRANGE_AMAZON_SP_API_ACCOUNT_REF',
  marketplaceId: 'LAGRANGE_AMAZON_SP_API_MARKETPLACE_ID',
});

// Official SP-API selling regions (https://developer-docs.amazon/sp-api/docs/sp-api-endpoints).
// awsRegion is descriptive only: SigV4 signing is not required, so nothing
// signs with it.
export const SP_API_REGIONS = Object.freeze({
  NA: Object.freeze({ endpoint: 'https://sellingpartnerapi-na.amazon.com', awsRegion: 'us-east-1' }),
  EU: Object.freeze({ endpoint: 'https://sellingpartnerapi-eu.amazon.com', awsRegion: 'eu-west-1' }),
  FE: Object.freeze({ endpoint: 'https://sellingpartnerapi-fe.amazon.com', awsRegion: 'us-west-2' }),
});

// Official marketplace ids by region (https://developer-docs.amazon/sp-api/docs/marketplace-ids).
// A marketplace is only ever sent to its own region's endpoint.
export const MARKETPLACE_REGION = Object.freeze({
  A2EUQ1WTGCTBG2: 'NA', ATVPDKIKX0DER: 'NA', A1AM78C64UM0Y8: 'NA', A2Q3Y263D00KWC: 'NA',
  A28R8C7NBKEWEA: 'EU', A1RKKUPIHCS9HS: 'EU', A1F83G8C2ARO7P: 'EU', A13V1IB3VIYZZH: 'EU',
  AMEN7PMS3EDWL: 'EU', A1805IZSGTT6HS: 'EU', A1PA6795UKMFR9: 'EU', APJ6JRA9NG5V4: 'EU',
  A2NODRKZP88ZB9: 'EU', AE08WJ6YKNBMC: 'EU', A1C3SOZRARQ6R3: 'EU', ARBP9OOSHTCHU: 'EU',
  A33AVAJ2PDY3EV: 'EU', A17E79C6D8DWNP: 'EU', A2VIGQ35RCS4UG: 'EU', A21TJRUUN4KGV: 'EU',
  A19VAU5U5O7RUS: 'FE', A39IBJ37TRP1C6: 'FE', A1VC38T7YXB528: 'FE',
});

const OPAQUE_REF = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
// LWA documents a 2048-byte max for tokens; secrets are single-line opaque strings.
const SECRET_SHAPE = /^[\x21-\x7E]{1,2048}$/;

// Closed vocabulary, based on the codes chosen in docs/provider-selection.md.
// Only reachable states exist: AUTH_EXPIRED is not, because a cached token
// is refreshed before expiry and SP-API reports an expired token as a plain
// 403, indistinguishable from a missing role without parsing provider text.
export const AMAZON_SP_API_ERROR_CODES = Object.freeze([
  'AMAZON_CONFIG_MISSING',
  'AMAZON_CONFIG_INVALID',
  'AUTH_REQUIRED',
  'PERMISSION_DENIED',
  'RATE_LIMITED',
  'PROVIDER_UNAVAILABLE',
  'INVALID_PROVIDER_RESPONSE',
  // Reports API (Step 4).
  'INVALID_REQUEST', // 400/404/other 4xx from SP-API: our request was refused as such
  'REPORT_PENDING', // bounded polling ended before a terminal status
  'REPORT_CANCELLED', // Amazon cancelled the report (incl. "no data to return")
  'REPORT_FATAL', // Amazon stopped processing with a fatal error
]);

// Safe structured error: static message, field names only, no cause chain
// (a wrapped error could carry a secret), no values.
export class AmazonSpApiError extends Error {
  constructor(code, message, details = {}) {
    if (!AMAZON_SP_API_ERROR_CODES.includes(code)) throw new Error(`Unknown AmazonSpApiError code: ${code}`);
    super(message);
    this.name = 'AmazonSpApiError';
    this.code = code;
    this.details = details;
  }
  toJSON() {
    return { name: this.name, code: this.code, message: this.message, ...this.details };
  }
}

// Holds the three secrets privately. JSON.stringify, util.inspect, string
// coercion, and Object.keys/entries expose nothing; only the auth module
// reads them, through readSecrets().
const SECRETS = new WeakMap();
export class AmazonSpApiCredentials {
  constructor({ clientId, clientSecret, refreshToken }) {
    SECRETS.set(this, Object.freeze({ clientId, clientSecret, refreshToken }));
    Object.freeze(this);
  }
  toJSON() {
    return '[REDACTED_AMAZON_SP_API_CREDENTIALS]';
  }
  toString() {
    return '[REDACTED_AMAZON_SP_API_CREDENTIALS]';
  }
  [inspect.custom]() {
    return '[REDACTED_AMAZON_SP_API_CREDENTIALS]';
  }
}
export function readSecrets(credentials) {
  const secrets = SECRETS.get(credentials);
  if (!secrets) throw new AmazonSpApiError('AUTH_REQUIRED', 'Amazon SP-API credentials are not configured');
  return secrets;
}

// env: environment map (default process.env). Non-secret options may be
// given structurally and win over the environment. Secrets are read from
// the environment only — never from arguments or files in the repository.
export function resolveAmazonSpApiConfig({ env = process.env, accountRef, marketplaceId, region } = {}) {
  const read = (name) => {
    const value = env?.[name];
    return typeof value === 'string' && value.length > 0 ? value : null;
  };
  const values = {
    clientId: read(AMAZON_SP_API_ENV.clientId),
    clientSecret: read(AMAZON_SP_API_ENV.clientSecret),
    refreshToken: read(AMAZON_SP_API_ENV.refreshToken),
    accountRef: accountRef ?? read(AMAZON_SP_API_ENV.accountRef),
    marketplaceId: marketplaceId ?? read(AMAZON_SP_API_ENV.marketplaceId),
  };

  const missing = Object.keys(values).filter((field) => values[field] === null || values[field] === undefined);
  if (missing.length > 0) {
    return { ok: false, error: new AmazonSpApiError('AMAZON_CONFIG_MISSING', 'Amazon SP-API configuration is incomplete', { missing }) };
  }

  const invalid = [];
  for (const field of ['clientId', 'clientSecret', 'refreshToken']) {
    if (!SECRET_SHAPE.test(values[field])) invalid.push(field);
  }
  if (typeof values.accountRef !== 'string' || !OPAQUE_REF.test(values.accountRef)) invalid.push('accountRef');
  const marketplaceRegion = MARKETPLACE_REGION[values.marketplaceId];
  if (!marketplaceRegion) invalid.push('marketplaceId');
  if (region !== undefined && (!SP_API_REGIONS[region] || (marketplaceRegion && region !== marketplaceRegion))) invalid.push('region');
  if (invalid.length > 0) {
    return { ok: false, error: new AmazonSpApiError('AMAZON_CONFIG_INVALID', 'Amazon SP-API configuration is invalid', { invalid }) };
  }

  const config = Object.freeze({
    accountRef: values.accountRef,
    marketplaceId: values.marketplaceId,
    region: marketplaceRegion,
    endpoint: SP_API_REGIONS[marketplaceRegion].endpoint,
    credentials: new AmazonSpApiCredentials(values),
  });
  return { ok: true, config };
}

// Safe introspection: booleans for secrets, values only for non-secrets.
export function describeAmazonSpApiConfig({ env = process.env } = {}) {
  const has = (name) => typeof env?.[name] === 'string' && env[name].length > 0;
  return {
    clientIdConfigured: has(AMAZON_SP_API_ENV.clientId),
    clientSecretConfigured: has(AMAZON_SP_API_ENV.clientSecret),
    refreshTokenConfigured: has(AMAZON_SP_API_ENV.refreshToken),
    accountRef: has(AMAZON_SP_API_ENV.accountRef) && OPAQUE_REF.test(env[AMAZON_SP_API_ENV.accountRef]) ? env[AMAZON_SP_API_ENV.accountRef] : null,
    marketplaceId: MARKETPLACE_REGION[env?.[AMAZON_SP_API_ENV.marketplaceId]] ? env[AMAZON_SP_API_ENV.marketplaceId] : null,
  };
}
