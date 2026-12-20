// Login with Amazon (LWA) token exchange for SP-API (Phase 5 / Step 3).
//
// Current official model (rechecked 2026-10-08): SP-API requests carry an
// LWA access token in `x-amz-access-token`; AWS IAM / Signature Version 4
// have not been required since 2023-10-02, so neither is implemented.
// Token request: POST https://api.amazon.com/auth/o2/token,
// application/x-www-form-urlencoded;charset=UTF-8,
// grant_type=refresh_token + refresh_token + client_id + client_secret
// (no scope). Response: access_token, token_type=bearer, expires_in (3600).
//
// This module never logs, never persists, and never puts a secret or token
// into an error. Access tokens live only in this process's memory. No
// retries; no report or seller-data request exists here.
import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { AmazonSpApiError, readSecrets } from './config.js';

export const LWA_TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
export const DEFAULT_TOKEN_TIMEOUT_MS = 10_000;
// A cached token is treated as expired this long before Amazon's expiry, so
// a request never starts with a token about to lapse mid-flight.
export const TOKEN_EXPIRY_SKEW_MS = 60_000;
export const SP_API_USER_AGENT = 'Lagrange-ProductIntelligence/0.1 (Language=JavaScript; Platform=Node.js)';
const MAX_TOKEN_BYTES = 2048;

// OAuth error codes are a closed vocabulary; only these are surfaced, so a
// provider body is never echoed.
const OAUTH_ERRORS = new Set(['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type', 'invalid_scope', 'server_error', 'temporarily_unavailable']);

const safeError = (code, message, details = {}) => new AmazonSpApiError(code, message, { provider: 'amazon-lwa', ...details });

// Default transport: global fetch with an abort signal. Returns
// { status, text }. Tests inject a fake with the same contract.
export async function fetchTransport({ url, method, headers, body, signal }) {
  const response = await fetch(url, { method, headers, body, signal });
  return { status: response.status, text: await response.text() };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// HTTP / OAuth failure -> stable safe code. LWA cannot tell an expired
// refresh token from a revoked one (both invalid_grant): the operator must
// re-authorize either way -> AUTH_REQUIRED.
function mapTokenFailure(status, body) {
  const oauthError = typeof body?.error === 'string' && OAUTH_ERRORS.has(body.error) ? body.error : null;
  const details = { status, ...(oauthError ? { oauthError } : {}) };
  if (status === 429) return safeError('RATE_LIMITED', 'LWA token endpoint rate limit reached', details);
  if (status >= 500 || oauthError === 'server_error' || oauthError === 'temporarily_unavailable') {
    return safeError('PROVIDER_UNAVAILABLE', 'LWA token endpoint is unavailable', details);
  }
  if (oauthError === 'invalid_grant') return safeError('AUTH_REQUIRED', 'refresh token was rejected; re-authorize the application', details);
  if (oauthError === 'invalid_client' || status === 401) return safeError('AUTH_REQUIRED', 'client credentials were rejected', details);
  if (oauthError === 'unauthorized_client' || status === 403) return safeError('PERMISSION_DENIED', 'application is not authorized for this grant', details);
  return safeError('AUTH_REQUIRED', 'token request was rejected', details);
}

function validateTokenResponse(body) {
  const ok = body && typeof body === 'object'
    && typeof body.access_token === 'string' && body.access_token.length > 0 && Buffer.byteLength(body.access_token) <= MAX_TOKEN_BYTES
    && /^[\x21-\x7E]+$/.test(body.access_token)
    && typeof body.token_type === 'string' && body.token_type.toLowerCase() === 'bearer'
    && Number.isInteger(body.expires_in) && body.expires_in > 0 && body.expires_in <= 86_400;
  if (!ok) throw safeError('INVALID_PROVIDER_RESPONSE', 'LWA token response is malformed');
  // Extra fields (e.g. the echoed refresh_token) are ignored and dropped.
  return { accessToken: body.access_token, expiresInSeconds: body.expires_in };
}

// Authenticated request context for a future report client. The access
// token is private: JSON, inspect and string coercion show only safe fields.
const TOKENS = new WeakMap();
export class AmazonRequestContext {
  constructor({ endpoint, region, marketplaceId, accountRef, accessToken, expiresAt }) {
    this.endpoint = endpoint;
    this.region = region;
    this.marketplaceId = marketplaceId;
    this.accountRef = accountRef;
    this.expiresAt = expiresAt;
    TOKENS.set(this, accessToken);
    Object.freeze(this);
  }
  // Headers the official docs require on every SP-API request, except
  // `host`: Node's fetch owns Host (a manual value is silently replaced by
  // the URL's host), so the endpoint URL itself satisfies that requirement.
  requestHeaders(now = new Date()) {
    return {
      'x-amz-access-token': TOKENS.get(this),
      'x-amz-date': now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''),
      'user-agent': SP_API_USER_AGENT,
    };
  }
  toJSON() {
    return { endpoint: this.endpoint, region: this.region, marketplaceId: this.marketplaceId, accountRef: this.accountRef, expiresAt: this.expiresAt, accessToken: '[REDACTED]' };
  }
  [inspect.custom]() {
    return `AmazonRequestContext ${JSON.stringify(this.toJSON())}`;
  }
}

// One provider per process (or per test). config: from
// resolveAmazonSpApiConfig. Cache key: SHA-256 of client id + refresh token,
// so the key itself never contains a secret.
export function createAmazonAuth({
  transport = fetchTransport,
  clock = () => Date.now(),
  timeoutMs = DEFAULT_TOKEN_TIMEOUT_MS,
  skewMs = TOKEN_EXPIRY_SKEW_MS,
} = {}) {
  const cache = new Map(); // key -> { accessToken, expiresAt }
  const inflight = new Map(); // key -> Promise (single-flight per auth identity)
  const telemetry = { authAttempted: 0, authSucceeded: 0, authFailed: 0, authCacheReused: 0 };

  async function exchange(secrets) {
    telemetry.authAttempted++;
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(safeError('PROVIDER_UNAVAILABLE', 'LWA token request timed out', { reason: 'TIMEOUT' }));
      }, timeoutMs);
    });
    let response;
    try {
      response = await Promise.race([
        transport({
          url: LWA_TOKEN_URL,
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: secrets.refreshToken,
            client_id: secrets.clientId,
            client_secret: secrets.clientSecret,
          }).toString(),
          signal: controller.signal,
        }),
        timeout,
      ]);
    } catch (err) {
      telemetry.authFailed++;
      if (err instanceof AmazonSpApiError) throw err;
      // DNS, reset, abort... never forward the original error (its message
      // or cause could echo the request).
      throw safeError('PROVIDER_UNAVAILABLE', 'LWA token endpoint could not be reached', { reason: 'NETWORK' });
    } finally {
      clearTimeout(timer);
    }
    const body = parseJson(typeof response?.text === 'string' ? response.text : '');
    if (!Number.isInteger(response?.status)) {
      telemetry.authFailed++;
      throw safeError('INVALID_PROVIDER_RESPONSE', 'LWA token response is malformed');
    }
    if (response.status !== 200) {
      telemetry.authFailed++;
      throw mapTokenFailure(response.status, body);
    }
    try {
      const { accessToken, expiresInSeconds } = validateTokenResponse(body);
      telemetry.authSucceeded++;
      return { accessToken, expiresAt: clock() + expiresInSeconds * 1000 };
    } catch (err) {
      telemetry.authFailed++;
      throw err;
    }
  }

  async function accessTokenFor(config) {
    if (!config?.credentials) throw safeError('AUTH_REQUIRED', 'Amazon SP-API credentials are not configured');
    const secrets = readSecrets(config.credentials);
    const key = createHash('sha256').update(`${secrets.clientId}\u0000${secrets.refreshToken}`).digest('hex');
    const cached = cache.get(key);
    if (cached && clock() < cached.expiresAt - skewMs) {
      telemetry.authCacheReused++;
      return cached;
    }
    if (inflight.has(key)) {
      telemetry.authCacheReused++;
      return inflight.get(key);
    }
    const pending = exchange(secrets)
      .then((token) => {
        cache.set(key, token);
        return token;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, pending);
    return pending;
  }

  return {
    // -> AmazonRequestContext for config's marketplace/endpoint.
    async getRequestContext(config) {
      const { accessToken, expiresAt } = await accessTokenFor(config);
      return new AmazonRequestContext({
        endpoint: config.endpoint,
        region: config.region,
        marketplaceId: config.marketplaceId,
        accountRef: config.accountRef,
        accessToken,
        expiresAt: new Date(expiresAt).toISOString(),
      });
    },
    telemetry: () => ({ ...telemetry }),
    clear: () => cache.clear(),
  };
}
