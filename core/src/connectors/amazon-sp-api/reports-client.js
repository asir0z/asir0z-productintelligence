// Minimal SP-API Reports API (2021-06-30) client for the Phase 5 / Step 4
// Sales & Traffic smoke. Exactly four operations: createReport, getReport
// (bounded polling), getReportDocument, document download. Read-only; no
// cancel, no schedules, no other report type. Not a generic SDK.
//
// Official sources (rechecked 2026-10-08): see docs/providers/amazon-live-smoke.md.
//   POST /reports/2021-06-30/reports                    -> 202 { reportId }
//   GET  /reports/2021-06-30/reports/{reportId}         -> 200 Report
//   GET  /reports/2021-06-30/documents/{documentId}     -> 200 { reportDocumentId, url, compressionAlgorithm? }
//   processingStatus: IN_QUEUE | IN_PROGRESS | DONE | CANCELLED | FATAL
//   document url: pre-signed, expires after 5 minutes; plain GET; GZIP if
//   compressionAlgorithm = GZIP.
//
// Every SP-API call goes through the Step 3 request context (LWA token in
// x-amz-access-token; no IAM, no SigV4). The pre-signed document URL is
// fetched WITHOUT any SP-API header, so the access token never leaves for
// the storage host. Documents stay in memory. No automatic retries.
import { gunzipSync } from 'node:zlib';
import { AmazonSpApiError } from './config.js';
import { fetchTransport } from './auth.js';
import { SALES_AND_TRAFFIC_REPORT_TYPE } from './sales-traffic-normalizer.js';

export const REPORTS_API_BASE = '/reports/2021-06-30';
export const DEFAULT_SP_API_TIMEOUT_MS = 15_000;
// getReport allows 2 req/s (burst 15); reports take minutes. 15 s between
// polls for at most 10 minutes is <= 40 polls, far under the limits.
export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_POLL_DEADLINE_MS = 10 * 60_000;
export const MIN_POLL_INTERVAL_MS = 1_000;
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;

const POLLING_STATUSES = new Set(['IN_QUEUE', 'IN_PROGRESS']);
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const REPORT_ID = /^[A-Za-z0-9._-]{1,128}$/;
// SP-API error codes are surfaced only from this closed set, so a provider
// message is never echoed.
const SP_API_ERROR_CODES = new Set(['InvalidInput', 'InvalidParameterValue', 'Unauthorized', 'Unauthenticated', 'Forbidden', 'NotFound', 'QuotaExceeded', 'InternalFailure', 'ServiceUnavailable']);

const safeError = (code, message, details = {}) => new AmazonSpApiError(code, message, { provider: 'amazon-sp-api', ...details });

// Default byte transport for the pre-signed download. Returns { status, bytes }.
export async function fetchBytesTransport({ url, method, headers, signal }) {
  const response = await fetch(url, { method, headers, signal });
  return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// "YYYY-MM" -> createReport window + the expected inclusive report dates.
// Sales & Traffic uses dates only ("the time component is ignored"), so the
// window is the first and last calendar day of the month.
export function monthWindow(month, now = new Date()) {
  const m = MONTH.exec(month ?? '');
  if (!m) throw safeError('AMAZON_CONFIG_INVALID', 'target month must be YYYY-MM', { invalid: ['targetMonth'] });
  const year = Number(m[1]);
  const index = Number(m[2]) - 1;
  const start = new Date(Date.UTC(year, index, 1));
  const nextMonth = new Date(Date.UTC(year, index + 1, 1));
  const lastDay = new Date(nextMonth.getTime() - 86_400_000);
  const current = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  // Only a completed month (end must not be in the future) inside Amazon's
  // two-year window.
  const twoYearsAgo = Date.UTC(now.getUTCFullYear() - 2, now.getUTCMonth(), now.getUTCDate());
  if (nextMonth.getTime() > current || start.getTime() < twoYearsAgo) {
    throw safeError('AMAZON_CONFIG_INVALID', 'target month must be a completed month within the last two years', { invalid: ['targetMonth'] });
  }
  const day = (d) => d.toISOString().slice(0, 10);
  return {
    dataStartTime: `${day(start)}T00:00:00Z`,
    dataEndTime: `${day(lastDay)}T23:59:59Z`,
    expectedStartDate: day(start),
    expectedEndDate: day(lastDay),
    periodStart: start.toISOString(),
    periodEnd: nextMonth.toISOString(),
  };
}

function mapSpApiFailure(status, body, operation) {
  const first = Array.isArray(body?.errors) ? body.errors[0] : null;
  const providerError = typeof first?.code === 'string' && SP_API_ERROR_CODES.has(first.code) ? first.code : null;
  const details = { operation, status, ...(providerError ? { providerError } : {}) };
  if (status === 429) return safeError('RATE_LIMITED', 'SP-API rate limit reached', details);
  if (status >= 500) return safeError('PROVIDER_UNAVAILABLE', 'SP-API is unavailable', details);
  if (status === 401) return safeError('AUTH_REQUIRED', 'SP-API rejected the access token', details);
  // 403 covers a missing role (e.g. Brand Analytics) and an unauthorized
  // marketplace; SP-API does not distinguish them by status.
  if (status === 403) return safeError('PERMISSION_DENIED', 'SP-API denied access to this operation', details);
  return safeError('INVALID_REQUEST', 'SP-API refused the request', details);
}

// auth: createAmazonAuth(); config: resolveAmazonSpApiConfig().config.
export function createAmazonReportsClient({
  auth,
  config,
  transport = fetchTransport,
  downloadTransport = fetchBytesTransport,
  clock = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = DEFAULT_SP_API_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  pollDeadlineMs = DEFAULT_POLL_DEADLINE_MS,
} = {}) {
  if (!auth || !config) throw safeError('AUTH_REQUIRED', 'Amazon SP-API auth and configuration are required');
  if (!(pollIntervalMs >= MIN_POLL_INTERVAL_MS) || !(pollDeadlineMs > 0) || !Number.isFinite(pollDeadlineMs)) {
    throw safeError('AMAZON_CONFIG_INVALID', 'polling must have a finite deadline and an interval of at least 1 s', { invalid: ['polling'] });
  }
  const calls = { spApi: 0, createReport: 0, getReport: 0, getReportDocument: 0, documentDownload: 0 };
  // Header NAMES actually sent (diagnostics only; never values).
  const sentHeaderNames = new Set();

  async function withTimeout(run, operation) {
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(safeError('PROVIDER_UNAVAILABLE', 'SP-API request timed out', { operation, reason: 'TIMEOUT' }));
      }, timeoutMs);
    });
    try {
      return await Promise.race([run(controller.signal), timeout]);
    } catch (err) {
      if (err instanceof AmazonSpApiError) throw err;
      throw safeError('PROVIDER_UNAVAILABLE', 'SP-API could not be reached', { operation, reason: 'NETWORK' });
    } finally {
      clearTimeout(timer);
    }
  }

  async function spApi(method, path, operation, body) {
    const ctx = await auth.getRequestContext(config);
    const headers = { ...ctx.requestHeaders(new Date(clock())), accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    for (const name of Object.keys(headers)) sentHeaderNames.add(name);
    calls.spApi++;
    calls[operation]++;
    const response = await withTimeout((signal) => transport({
      url: `${ctx.endpoint}${REPORTS_API_BASE}${path}`,
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    }), operation);
    if (!Number.isInteger(response?.status)) throw safeError('INVALID_PROVIDER_RESPONSE', 'SP-API response is malformed', { operation });
    const parsed = parseJson(typeof response.text === 'string' ? response.text : '');
    if (response.status < 200 || response.status >= 300) throw mapSpApiFailure(response.status, parsed, operation);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw safeError('INVALID_PROVIDER_RESPONSE', 'SP-API response is not a JSON object', { operation });
    return parsed;
  }

  // One marketplace, CHILD ASIN grain, MONTH granularity, one month.
  async function createSalesAndTrafficReport({ month, now = new Date(clock()) }) {
    const window = monthWindow(month, now);
    const body = {
      reportType: SALES_AND_TRAFFIC_REPORT_TYPE,
      marketplaceIds: [config.marketplaceId],
      dataStartTime: window.dataStartTime,
      dataEndTime: window.dataEndTime,
      reportOptions: { dateGranularity: 'MONTH', asinGranularity: 'CHILD' },
    };
    const res = await spApi('POST', '/reports', 'createReport', body);
    if (typeof res.reportId !== 'string' || !REPORT_ID.test(res.reportId)) throw safeError('INVALID_PROVIDER_RESPONSE', 'createReport returned no valid reportId', { operation: 'createReport' });
    return { reportId: res.reportId, window };
  }

  // Bounded: stops at DONE/CANCELLED/FATAL, at the deadline, or after the
  // poll cap, whichever comes first. A 429 or any error ends polling (no retry).
  async function waitForReport(reportId) {
    const deadline = clock() + pollDeadlineMs;
    const maxPolls = Math.ceil(pollDeadlineMs / pollIntervalMs) + 1;
    let polls = 0;
    let lastStatus = null;
    while (polls < maxPolls) {
      polls++;
      const res = await spApi('GET', `/reports/${encodeURIComponent(reportId)}`, 'getReport');
      // 2021-06-30 returns the Report object itself; tolerate a payload wrapper.
      const report = res.processingStatus === undefined && res.payload && typeof res.payload === 'object' ? res.payload : res;
      lastStatus = report.processingStatus;
      if (lastStatus === 'DONE') {
        if (typeof report.reportDocumentId !== 'string' || !REPORT_ID.test(report.reportDocumentId)) {
          throw safeError('INVALID_PROVIDER_RESPONSE', 'DONE report has no valid reportDocumentId', { operation: 'getReport' });
        }
        return { processingStatus: 'DONE', reportDocumentId: report.reportDocumentId, polls };
      }
      if (lastStatus === 'CANCELLED') throw safeError('REPORT_CANCELLED', 'Amazon cancelled the report (this includes "no data to return")', { operation: 'getReport', polls });
      if (lastStatus === 'FATAL') throw safeError('REPORT_FATAL', 'Amazon stopped processing the report with a fatal error', { operation: 'getReport', polls });
      if (!POLLING_STATUSES.has(lastStatus)) throw safeError('INVALID_PROVIDER_RESPONSE', 'getReport returned an unknown processingStatus', { operation: 'getReport' });
      if (clock() + pollIntervalMs > deadline) break;
      await sleep(pollIntervalMs);
    }
    throw safeError('REPORT_PENDING', 'report did not finish before the polling deadline', { operation: 'getReport', polls, lastStatus });
  }

  async function getReportDocument(reportDocumentId) {
    const res = await spApi('GET', `/documents/${encodeURIComponent(reportDocumentId)}`, 'getReportDocument');
    let url;
    try {
      url = new URL(res.url);
    } catch {
      url = null;
    }
    if (!url || url.protocol !== 'https:' || res.reportDocumentId !== reportDocumentId) {
      throw safeError('INVALID_PROVIDER_RESPONSE', 'getReportDocument returned an invalid document reference', { operation: 'getReportDocument' });
    }
    if (res.compressionAlgorithm !== undefined && res.compressionAlgorithm !== 'GZIP') {
      throw safeError('INVALID_PROVIDER_RESPONSE', 'unsupported compressionAlgorithm', { operation: 'getReportDocument' });
    }
    // The url is a credential for 5 minutes: kept non-enumerable so it never
    // serializes into a result or a log.
    const doc = { reportDocumentId, compressionAlgorithm: res.compressionAlgorithm ?? null };
    Object.defineProperty(doc, 'url', { value: url.toString(), enumerable: false });
    return doc;
  }

  // -> { text, bytes, compressed } in memory. Never written to disk.
  async function downloadDocument(doc) {
    calls.documentDownload++;
    // No SP-API headers: the access token must not reach the storage host.
    const response = await withTimeout((signal) => downloadTransport({ url: doc.url, method: 'GET', headers: {}, signal }), 'documentDownload');
    if (!Number.isInteger(response?.status) || !Buffer.isBuffer(response.bytes)) throw safeError('INVALID_PROVIDER_RESPONSE', 'document download response is malformed', { operation: 'documentDownload' });
    if (response.status !== 200) {
      if (response.status === 403) throw safeError('INVALID_REQUEST', 'document URL was refused (it expires after 5 minutes)', { operation: 'documentDownload', status: 403 });
      throw mapSpApiFailure(response.status, null, 'documentDownload');
    }
    let bytes = response.bytes;
    if (bytes.length > MAX_DOCUMENT_BYTES) throw safeError('INVALID_PROVIDER_RESPONSE', 'report document is too large', { operation: 'documentDownload' });
    if (doc.compressionAlgorithm === 'GZIP') {
      try {
        bytes = gunzipSync(bytes, { maxOutputLength: MAX_DOCUMENT_BYTES });
      } catch {
        throw safeError('INVALID_PROVIDER_RESPONSE', 'report document could not be decompressed', { operation: 'documentDownload' });
      }
    }
    return { text: bytes.toString('utf8'), compressed: doc.compressionAlgorithm === 'GZIP' };
  }

  return {
    createSalesAndTrafficReport,
    waitForReport,
    getReportDocument,
    downloadDocument,
    calls: () => ({ ...calls }),
    sentHeaderNames: () => [...sentHeaderNames].sort(),
  };
}
