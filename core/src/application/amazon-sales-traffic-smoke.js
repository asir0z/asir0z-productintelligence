// Phase 5 / Step 4: explicitly opt-in, bounded, read-only Amazon SP-API
// Sales & Traffic live smoke. ONE account, ONE marketplace, ONE child ASIN,
// ONE completed calendar month. See docs/providers/amazon-live-smoke.md.
//
// Flow: gate -> config -> LWA (Step 3) -> createReport -> bounded getReport
// polling -> getReportDocument -> in-memory download -> shape check against
// the Step 2 normalizer -> target-row filter -> existing canonical import
// into an ISOLATED database (exact repeat must be NOOP) -> optional existing
// analysis pipeline -> secret scan -> sanitized result.
//
// The result carries states, booleans, field NAMES, counts of calls and
// canonical metric availability. It never carries tokens, secrets, raw
// report rows, business values, or temp paths. Nothing runs at import time.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { AMAZON_SP_API_ENV, AmazonSpApiError, readSecrets, resolveAmazonSpApiConfig } from '../connectors/amazon-sp-api/config.js';
import { createAmazonAuth, fetchTransport } from '../connectors/amazon-sp-api/auth.js';
import { createAmazonReportsClient, fetchBytesTransport, monthWindow } from '../connectors/amazon-sp-api/reports-client.js';
import { SALES_AND_TRAFFIC_REPORT_TYPE, normalizeAmazonSalesAndTrafficReport } from '../connectors/amazon-sp-api/sales-traffic-normalizer.js';
import { createExplicitAmazonIdentityResolver, importAmazonSalesAndTraffic } from './import-amazon-sales-traffic.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { runProductIntelligence } from './run-product-intelligence.js';
import { OPERATIONAL_METRIC_KEYS } from '../analysis/deterministic-analyzer.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS } from '../analysis/storefront-funnel-analyzer.js';
import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';

export const AMAZON_SMOKE_ENV = Object.freeze({
  optIn: 'LAGRANGE_AMAZON_LIVE_SMOKE',
  childAsin: 'LAGRANGE_AMAZON_SMOKE_CHILD_ASIN',
  month: 'LAGRANGE_AMAZON_SMOKE_MONTH',
});

const ASIN = /^[A-Z0-9]{10}$/;

// Step 2 structural assumptions (official schema property names).
const EXPECTED_TOP_LEVEL = ['reportSpecification', 'salesAndTrafficByAsin', 'salesAndTrafficByDate'];
const REQUIRED_FIELDS = {
  childAsinField: ['childAsin'],
  sessionsField: ['trafficByAsin', 'sessions'],
  pageViewsField: ['trafficByAsin', 'pageViews'],
  totalOrderItemsField: ['salesByAsin', 'totalOrderItems'],
  unitsOrderedField: ['salesByAsin', 'unitsOrdered'],
  orderedProductSalesField: ['salesByAsin', 'orderedProductSales'],
};
const KNOWN_ROW_KEYS = new Set(['parentAsin', 'childAsin', 'sku', 'salesByAsin', 'trafficByAsin']);
const KNOWN_SALES_KEYS = new Set(['unitsOrdered', 'unitsOrderedB2B', 'orderedProductSales', 'orderedProductSalesB2B', 'totalOrderItems', 'totalOrderItemsB2B']);
const KNOWN_TRAFFIC_KEYS = new Set([
  'browserSessions', 'browserSessionsB2B', 'mobileAppSessions', 'mobileAppSessionsB2B', 'sessions', 'sessionsB2B',
  'browserSessionPercentage', 'browserSessionPercentageB2B', 'mobileAppSessionPercentage', 'mobileAppSessionPercentageB2B', 'sessionPercentage', 'sessionPercentageB2B',
  'browserPageViews', 'browserPageViewsB2B', 'mobileAppPageViews', 'mobileAppPageViewsB2B', 'pageViews', 'pageViewsB2B',
  'browserPageViewsPercentage', 'browserPageViewsPercentageB2B', 'mobileAppPageViewsPercentage', 'mobileAppPageViewsPercentageB2B', 'pageViewsPercentage', 'pageViewsPercentageB2B',
  'buyBoxPercentage', 'buyBoxPercentageB2B', 'unitSessionPercentage', 'unitSessionPercentageB2B',
]);

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const at = (obj, path) => path.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
// Field names only; never values.
const safeKeyName = (k) => (/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(k) ? k : '[unrecognized-key]');

// Structural comparison of the real document with the Step 2 assumptions.
// Reports presence/shape and field NAMES only.
export function describeSalesAndTrafficShape(doc, targetChildAsin) {
  const rows = Array.isArray(doc?.salesAndTrafficByAsin) ? doc.salesAndTrafficByAsin : [];
  const target = rows.find((r) => r && r.childAsin === targetChildAsin) ?? null;
  const topLevelKeys = doc && typeof doc === 'object' ? Object.keys(doc).map(safeKeyName).sort() : [];
  const fields = {};
  for (const [name, path] of Object.entries(REQUIRED_FIELDS)) {
    const v = target ? at(target, path) : undefined;
    fields[name] = target === null ? 'ROW_ABSENT'
      : v === undefined ? 'MISSING'
        : name === 'childAsinField' ? (typeof v === 'string' ? 'PRESENT' : 'WRONG_TYPE')
          : name === 'orderedProductSalesField' ? (v && typeof v === 'object' && Number.isFinite(v.amount) && typeof v.currencyCode === 'string' ? 'PRESENT' : 'WRONG_TYPE')
            : (isCount(v) ? 'PRESENT' : 'WRONG_TYPE');
  }
  const salesKeys = target && target.salesByAsin && typeof target.salesByAsin === 'object' ? Object.keys(target.salesByAsin) : [];
  const trafficKeys = target && target.trafficByAsin && typeof target.trafficByAsin === 'object' ? Object.keys(target.trafficByAsin) : [];
  const rowKeys = target ? Object.keys(target) : [];
  const unknownFieldNames = [
    ...rowKeys.filter((k) => !KNOWN_ROW_KEYS.has(k)),
    ...salesKeys.filter((k) => !KNOWN_SALES_KEYS.has(k)).map((k) => `salesByAsin.${k}`),
    ...trafficKeys.filter((k) => !KNOWN_TRAFFIC_KEYS.has(k)).map((k) => `trafficByAsin.${k}`),
  ].map((k) => k.split('.').map(safeKeyName).join('.')).sort();
  const spec = doc?.reportSpecification;
  const specShapeMatched = !!spec && typeof spec === 'object'
    && spec.reportType === SALES_AND_TRAFFIC_REPORT_TYPE
    && typeof spec.dataStartTime === 'string' && typeof spec.dataEndTime === 'string'
    && Array.isArray(spec.marketplaceIds) && spec.reportOptions?.asinGranularity === 'CHILD';
  const allKeys = [...salesKeys, ...trafficKeys];
  return {
    topLevelKeys,
    reportSpecificationShapeMatched: specShapeMatched,
    targetRowFound: target !== null,
    targetRowHasSku: target ? target.sku !== undefined : null,
    otherRowsPresent: rows.length > (target ? 1 : 0),
    ...fields,
    b2bFieldsPresent: target ? allKeys.some((k) => k.endsWith('B2B')) : null,
    precomputedPercentagePresent: target ? allKeys.some((k) => k.includes('Percentage')) : null,
    unknownFieldNames,
    stepTwoShapeMatched: EXPECTED_TOP_LEVEL.every((k) => topLevelKeys.includes(k)) && specShapeMatched
      && (target === null || (Object.values(fields).every((f) => f === 'PRESENT') && target.sku === undefined)),
  };
}

function classify(err) {
  if (!(err instanceof AmazonSpApiError)) return 'BLOCKED_PROVIDER';
  switch (err.code) {
    case 'AMAZON_CONFIG_MISSING':
    case 'AMAZON_CONFIG_INVALID':
    case 'AUTH_REQUIRED':
      return 'BLOCKED_AUTH_CONFIGURATION';
    case 'PERMISSION_DENIED':
      return 'BLOCKED_PERMISSION';
    case 'INVALID_PROVIDER_RESPONSE':
      return 'BLOCKED_SEMANTIC_VALIDATION';
    default:
      return 'BLOCKED_PROVIDER';
  }
}

const safeErrorOf = (err) => (err instanceof AmazonSpApiError
  ? { code: err.code, message: err.message, ...(err.details?.operation ? { operation: err.details.operation } : {}), ...(err.details?.status ? { status: err.details.status } : {}), ...(err.details?.providerError ? { providerError: err.details.providerError } : {}), ...(err.details?.missing ? { missing: err.details.missing } : {}), ...(err.details?.invalid ? { invalid: err.details.invalid } : {}) }
  : { code: 'SMOKE_FAILED', message: 'the smoke failed unexpectedly' });

function metricAvailability(contract) {
  const keys = [...OPERATIONAL_METRIC_KEYS, ...STOREFRONT_FUNNEL_METRIC_KEYS];
  const available = [];
  const unavailable = [];
  for (const key of keys) {
    const m = contract?.intelligence?.metrics?.find((x) => x.key === key);
    if (m && m.state !== 'UNAVAILABLE') available.push(key);
    else unavailable.push(key);
  }
  return { available, unavailable };
}

function decisionSummary(before, after) {
  const items = (c) => (c?.decisions ? [c.decisions.primaryDecision, ...(c.decisions.alternatives ?? [])].filter(Boolean) : []);
  const beforeItems = items(before);
  const afterItems = items(after);
  const byObs = new Map(beforeItems.map((i) => [i.observation, i]));
  let sufficiencyChanged = 0;
  let gapsChanged = 0;
  let classificationChanged = 0;
  for (const a of afterItems) {
    const b = byObs.get(a.observation);
    if (!b) continue;
    if (b.decisionSufficiency !== a.decisionSufficiency) sufficiencyChanged++;
    if (JSON.stringify(b.knowledgeGaps) !== JSON.stringify(a.knowledgeGaps)) gapsChanged++;
    if (b.classification !== a.classification || b.priority !== a.priority || b.confidence !== a.confidence) classificationChanged++;
  }
  let causal = 0;
  JSON.stringify(after ?? {}, (k, v) => { if (k === 'causalClaimSupported' && v === true) causal++; return v; });
  return { decisionsBefore: beforeItems.length, decisionsAfter: afterItems.length, sufficiencyChanged, knowledgeGapsChanged: gapsChanged, classificationPriorityConfidenceChanged: classificationChanged, causalClaimsCreated: causal };
}

// options:
//   env               environment map (default process.env)
//   targetChildAsin   / targetMonth (YYYY-MM): override the smoke env vars
//   dbPath            isolated DB (default: fresh OS temp dir, deleted after)
//   publicCapturePath optional local public-product capture to exercise the
//                     existing analysis pipeline (no acquisition otherwise)
//   transport / downloadTransport / clock / sleep / poll* : injectable
export async function runAmazonSalesTrafficSmoke(options = {}) {
  const {
    env = process.env,
    transport = fetchTransport,
    downloadTransport = fetchBytesTransport,
    clock = () => Date.now(),
    sleep,
    pollIntervalMs,
    pollDeadlineMs,
    publicCapturePath = null,
  } = options;
  const result = {
    state: null,
    error: null,
    liveOptIn: env?.[AMAZON_SMOKE_ENV.optIn] === '1',
    configuration: null,
    marketplaceId: null,
    endpoint: null,
    targetChildAsin: null,
    targetMonth: null,
    auth: { lwaExchange: 'NOT_ATTEMPTED', accessTokenAccepted: null, iamUsed: false, sigV4Used: false },
    brandAnalyticsAccess: 'UNVERIFIED',
    report: { reportType: SALES_AND_TRAFFIC_REPORT_TYPE, marketplaceCount: 1, createReport: 'NOT_ATTEMPTED', reportIdReceived: false, polls: 0, finalProcessingStatus: null, getReportDocument: 'NOT_ATTEMPTED', documentDownload: 'NOT_ATTEMPTED', compressed: null },
    calls: { lwa: 0, spApi: 0, createReport: 0, getReport: 0, getReportDocument: 0, documentDownload: 0 },
    sentHeaderNames: [],
    shape: null,
    period: null,
    mapping: null,
    grossRevenue: { orderedProductSalesPresent: null, officialTaxSemanticsFound: false, mapped: false, decision: 'KEEP_UNKNOWN: official schema defines it only as price x units; tax treatment undocumented' },
    persistence: null,
    analysis: null,
    security: null,
  };
  if (!result.liveOptIn) {
    result.state = 'SKIPPED_NO_OPT_IN';
    return result;
  }

  // ------------------------------------------------------------- config
  const targetChildAsin = options.targetChildAsin ?? env?.[AMAZON_SMOKE_ENV.childAsin] ?? null;
  const targetMonth = options.targetMonth ?? env?.[AMAZON_SMOKE_ENV.month] ?? null;
  const missing = [];
  for (const name of [AMAZON_SP_API_ENV.clientId, AMAZON_SP_API_ENV.clientSecret, AMAZON_SP_API_ENV.refreshToken, AMAZON_SP_API_ENV.accountRef, AMAZON_SP_API_ENV.marketplaceId]) {
    if (!(typeof env?.[name] === 'string' && env[name].length > 0)) missing.push(name);
  }
  if (!targetChildAsin) missing.push(AMAZON_SMOKE_ENV.childAsin);
  if (!targetMonth) missing.push(AMAZON_SMOKE_ENV.month);
  result.configuration = {
    clientIdConfigured: !missing.includes(AMAZON_SP_API_ENV.clientId),
    clientSecretConfigured: !missing.includes(AMAZON_SP_API_ENV.clientSecret),
    refreshTokenConfigured: !missing.includes(AMAZON_SP_API_ENV.refreshToken),
    accountRefConfigured: !missing.includes(AMAZON_SP_API_ENV.accountRef),
    marketplaceConfigured: !missing.includes(AMAZON_SP_API_ENV.marketplaceId),
    targetChildAsinConfigured: !!targetChildAsin,
    targetMonthConfigured: !!targetMonth,
    missing,
  };
  if (missing.length > 0) {
    result.state = 'BLOCKED_AUTH_CONFIGURATION';
    result.error = { code: 'AMAZON_CONFIG_MISSING', message: 'live smoke configuration is incomplete; no provider request was made', missing };
    return result;
  }
  const resolved = resolveAmazonSpApiConfig({ env });
  if (!resolved.ok) {
    result.state = 'BLOCKED_AUTH_CONFIGURATION';
    result.error = safeErrorOf(resolved.error);
    return result;
  }
  const config = resolved.config;
  if (!ASIN.test(targetChildAsin)) {
    result.state = 'BLOCKED_AUTH_CONFIGURATION';
    result.error = { code: 'AMAZON_CONFIG_INVALID', message: 'target child ASIN is malformed', invalid: ['targetChildAsin'] };
    return result;
  }
  let window;
  try {
    window = monthWindow(targetMonth, new Date(clock()));
  } catch (err) {
    result.state = 'BLOCKED_AUTH_CONFIGURATION';
    result.error = safeErrorOf(err);
    return result;
  }
  Object.assign(result, { marketplaceId: config.marketplaceId, endpoint: config.endpoint, targetChildAsin, targetMonth });
  result.period = {
    providerRequest: { dataStartTime: window.dataStartTime, dataEndTime: window.dataEndTime },
    reportDates: null,
    canonical: null,
    oneMonthOnly: null,
  };

  // Values the scan must never find in any surface.
  const sensitive = Object.values(readSecrets(config.credentials));
  const tempDir = options.dbPath ? null : mkdtempSync(join(tmpdir(), 'lagrange-amazon-smoke-'));
  const dbPath = options.dbPath ?? join(tempDir, 'smoke.db');
  let documentText = null;

  try {
    // ---------------------------------------------------- provider calls
    const auth = createAmazonAuth({ transport, clock });
    const client = createAmazonReportsClient({ auth, config, transport, downloadTransport, clock, sleep, pollIntervalMs, pollDeadlineMs });
    const record = () => {
      const t = auth.telemetry();
      result.calls = { lwa: t.authAttempted, ...client.calls() };
      result.auth.lwaExchange = t.authSucceeded > 0 ? 'SUCCEEDED' : t.authAttempted > 0 ? 'FAILED' : 'NOT_ATTEMPTED';
      result.sentHeaderNames = client.sentHeaderNames();
    };
    let doc;
    let provenanceMeta;
    try {
      // Capture the token for the leak scan without exposing it.
      const ctx = await auth.getRequestContext(config);
      sensitive.push(ctx.requestHeaders()['x-amz-access-token']);
      result.report.createReport = 'FAILED';
      const created = await client.createSalesAndTrafficReport({ month: targetMonth, now: new Date(clock()) });
      result.report.createReport = 'SUCCEEDED';
      result.report.reportIdReceived = true;
      result.auth.accessTokenAccepted = true;
      result.brandAnalyticsAccess = 'VERIFIED';
      let done;
      try {
        done = await client.waitForReport(created.reportId);
      } catch (err) {
        result.report.polls = err.details?.polls ?? client.calls().getReport;
        result.report.finalProcessingStatus = err.code === 'REPORT_CANCELLED' ? 'CANCELLED' : err.code === 'REPORT_FATAL' ? 'FATAL' : err.details?.lastStatus ?? null;
        throw err;
      }
      result.report.polls = done.polls;
      result.report.finalProcessingStatus = 'DONE';
      result.report.getReportDocument = 'FAILED';
      const docRef = await client.getReportDocument(done.reportDocumentId);
      result.report.getReportDocument = 'SUCCEEDED';
      result.report.documentDownload = 'FAILED';
      const downloaded = await client.downloadDocument(docRef);
      result.report.documentDownload = 'SUCCEEDED';
      result.report.compressed = downloaded.compressed;
      documentText = downloaded.text;
      doc = JSON.parse(documentText);
      provenanceMeta = { reportId: created.reportId, reportDocumentId: done.reportDocumentId };
    } catch (err) {
      record();
      if (err instanceof SyntaxError) {
        result.state = 'BLOCKED_SEMANTIC_VALIDATION';
        result.error = { code: 'INVALID_PROVIDER_RESPONSE', message: 'report document is not valid JSON' };
        return result;
      }
      if (err instanceof AmazonSpApiError && err.code === 'PERMISSION_DENIED' && err.details?.operation === 'createReport') {
        // LWA worked and SP-API answered: the token was accepted, the role/marketplace was not.
        result.auth.accessTokenAccepted = true;
        result.brandAnalyticsAccess = 'NOT_AVAILABLE';
      }
      if (err instanceof AmazonSpApiError && err.details?.provider === 'amazon-sp-api' && err.code === 'AUTH_REQUIRED') result.auth.accessTokenAccepted = false;
      result.state = classify(err);
      result.error = safeErrorOf(err);
      return result;
    }
    record();

    // ------------------------------------------------------------- shape
    const shape = describeSalesAndTrafficShape(doc, targetChildAsin);
    result.shape = shape;
    result.grossRevenue.orderedProductSalesPresent = shape.orderedProductSalesField === 'PRESENT' ? true : shape.targetRowFound ? false : null;
    const spec = doc?.reportSpecification ?? {};
    result.period.reportDates = { dataStartTime: typeof spec.dataStartTime === 'string' ? spec.dataStartTime.slice(0, 32) : null, dataEndTime: typeof spec.dataEndTime === 'string' ? spec.dataEndTime.slice(0, 32) : null };
    const marketplaceEchoed = Array.isArray(spec.marketplaceIds) && spec.marketplaceIds.length === 1 && spec.marketplaceIds[0] === config.marketplaceId;
    result.auth.marketplaceAccepted = marketplaceEchoed;
    if (!shape.targetRowFound) {
      result.state = 'TARGET_NOT_PRESENT';
      result.error = { code: 'TARGET_NOT_PRESENT', message: 'the target child ASIN is not in the report for this marketplace and month; no other product was substituted' };
      return result;
    }

    // Normalize the WHOLE document first (validates every row against the
    // Step 2 contract), then persist only the target row.
    const documentSha256 = createHash('sha256').update(documentText).digest('hex');
    const fetchedAt = new Date(clock()).toISOString();
    const metadata = { accountRef: config.accountRef, marketplaceId: config.marketplaceId, ...provenanceMeta, documentSha256, fetchedAt };
    const full = normalizeAmazonSalesAndTrafficReport(doc, metadata);
    if (!full.ok) {
      result.state = 'BLOCKED_SEMANTIC_VALIDATION';
      result.error = { code: full.errors[0].code, message: full.errors[0].message, ...(full.errors[0].field ? { field: safeKeyName(full.errors[0].field) } : {}) };
      return result;
    }
    const canonical = full.period;
    result.period.canonical = canonical;
    result.period.oneMonthOnly = canonical.periodStart === window.periodStart && canonical.periodEnd === window.periodEnd;
    if (!result.period.oneMonthOnly) {
      result.state = 'BLOCKED_SEMANTIC_VALIDATION';
      result.error = { code: 'UNSUPPORTED_REPORT_PERIOD', message: 'report period does not equal the requested month' };
      return result;
    }
    const targetFunnel = full.funnel.find((f) => f.externalProductId === targetChildAsin);
    const targetOps = full.operational.find((o) => o.externalProductId === targetChildAsin);
    result.mapping = {
      sessionsObserved: isCount(targetFunnel?.sessions),
      productViewsObserved: isCount(targetFunnel?.productViews),
      purchasesObserved: isCount(targetFunnel?.purchases),
      unitsSoldObserved: isCount(targetOps?.unitsSold),
      impressions: targetFunnel && 'impressions' in targetFunnel ? 'MAPPED' : 'UNKNOWN',
      addToCart: targetFunnel && 'addToCart' in targetFunnel ? 'MAPPED' : 'UNKNOWN',
      checkoutStarts: targetFunnel && 'checkoutStarts' in targetFunnel ? 'MAPPED' : 'UNKNOWN',
      returnUnits: targetOps && 'returnUnits' in targetOps ? 'MAPPED' : 'UNKNOWN',
      grossRevenue: targetOps && 'grossRevenue' in targetOps ? 'MAPPED' : 'UNKNOWN',
    };

    // ------------------------------------------------------- persistence
    const filtered = { ...doc, salesAndTrafficByAsin: doc.salesAndTrafficByAsin.filter((r) => r?.childAsin === targetChildAsin) };
    let baseline = null;
    if (publicCapturePath) {
      baseline = (await runProductIntelligence({ input: targetChildAsin, fixturePath: publicCapturePath, apifyToken: null, allowNewRun: false, requestSource: 'test', dbPath, eventSink: () => {} })).deliveryContract ?? null;
    }
    const db = initDb(dbPath);
    let first;
    let repeat;
    const counts = () => ({
      evidence: db.prepare('SELECT COUNT(*) AS n FROM evidence').get().n,
      analyses: db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n,
    });
    let before;
    let afterFirst;
    let afterRepeat;
    try {
      const repo = createRepository(db);
      const { tenant, channelAccount } = bootstrapDefaultContext(db, repo);
      if (!repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: targetChildAsin })) {
        repo.upsertListing({ channelAccountId: channelAccount.id, canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: `amazon ${targetChildAsin}` }).id, platform: 'amazon', externalId: targetChildAsin });
      }
      const identityResolver = createExplicitAmazonIdentityResolver({ repo, channelAccountId: channelAccount.id, mapping: { [`${config.marketplaceId}:${targetChildAsin}`]: targetChildAsin } });
      before = counts();
      first = importAmazonSalesAndTraffic(filtered, metadata, { db, repo, identityResolver });
      afterFirst = counts();
      repeat = importAmazonSalesAndTraffic(filtered, { ...metadata, fetchedAt: new Date(clock() + 1000).toISOString() }, { db, repo, identityResolver });
      afterRepeat = counts();
    } finally {
      db.close();
    }
    result.persistence = {
      smokeDb: options.dbPath ? 'CALLER_PROVIDED_ISOLATED' : 'OS_TEMP_DELETED_AFTER',
      existingEvidenceStoreUsed: true,
      amazonSpecificDbCreated: false,
      firstImport: first.status === 'SUCCESS' ? first.batchStatus : first.error,
      evidenceRowsAdded: afterFirst.evidence - before.evidence,
      exactRepeat: repeat.status === 'SUCCESS' ? repeat.batchStatus : repeat.error,
      evidenceRowsAddedOnRepeat: afterRepeat.evidence - afterFirst.evidence,
      rawDocumentPersisted: false,
      provenanceFields: Object.keys(full.provenance[0]).sort(),
    };
    if (first.status !== 'SUCCESS') {
      result.state = 'BLOCKED_SEMANTIC_VALIDATION';
      result.error = { code: first.error, message: 'canonical import rejected the target row' };
      return result;
    }

    // ---------------------------------------------------------- analysis
    let contracts = [];
    if (publicCapturePath && baseline) {
      const analysesBefore = afterRepeat.analyses;
      const reuse1 = (await runProductIntelligence({ input: targetChildAsin, fixturePath: null, apifyToken: null, allowNewRun: false, requestSource: 'test', dbPath, eventSink: () => {} })).deliveryContract;
      const mid = initDb(dbPath);
      const analysesMid = mid.prepare('SELECT COUNT(*) AS n FROM analyses').get().n;
      mid.close();
      const reuse2 = (await runProductIntelligence({ input: targetChildAsin, fixturePath: null, apifyToken: null, allowNewRun: false, requestSource: 'test', dbPath, eventSink: () => {} })).deliveryContract;
      const end = initDb(dbPath);
      const analysesEnd = end.prepare('SELECT COUNT(*) AS n FROM analyses').get().n;
      end.close();
      contracts = [baseline, reuse1, reuse2];
      const { available, unavailable } = metricAvailability(reuse1);
      result.analysis = {
        executed: true,
        schemaVersion: reuse1?.schemaVersion ?? null,
        firstReuse: analysesMid - analysesBefore === 1 ? 'LOCAL_REANALYSIS' : `ANALYSES_ADDED_${analysesMid - analysesBefore}`,
        secondReuse: analysesEnd === analysesMid ? 'NO_RECOMPUTATION' : 'RECOMPUTED',
        extraProviderCallOnReuse: false,
        canonicalMetricsAvailable: available,
        canonicalMetricsUnavailable: unavailable,
        ...decisionSummary(baseline, reuse1),
        rawAmazonRowsVisible: ['salesByAsin', 'trafficByAsin', 'unitSessionPercentage', SALES_AND_TRAFFIC_REPORT_TYPE].some((s) => JSON.stringify(reuse1).includes(s)),
      };
    } else {
      result.analysis = { executed: false, reason: 'NO_PUBLIC_CAPTURE: the existing pipeline needs a local public capture; no acquisition is started by the smoke' };
    }

    // ------------------------------------------------------------ verify
    const scanDb = initDb(dbPath);
    let dump = '';
    try {
      for (const { name } of scanDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) dump += JSON.stringify(scanDb.prepare(`SELECT * FROM "${name}"`).all());
    } finally {
      scanDb.close();
    }
    // The database file and its WAL/SHM siblings, read raw.
    const dbDir = dirname(dbPath);
    const files = readdirSync(dbDir).filter((f) => f.startsWith(basename(dbPath))).map((f) => {
      try {
        return readFileSync(join(dbDir, f)).toString('latin1');
      } catch {
        return '';
      }
    }).join('');
    // Calls are final here; the scan covers what a consumer would see.
    record();
    const surfaces = { result: JSON.stringify(result), dbRows: dump, dbFiles: files, delivery: JSON.stringify(contracts) };
    const leaks = Object.entries(surfaces).filter(([, text]) => sensitive.some((s) => s && text.includes(s))).map(([k]) => k);
    result.security = {
      secretLeakDetected: leaks.length > 0,
      leakSurfaces: leaks,
      scannedSurfaces: Object.keys(surfaces),
      rawDocumentRetained: false,
    };
    result.state = leaks.length > 0 ? 'BLOCKED_SEMANTIC_VALIDATION' : 'SUCCESS';
    if (leaks.length > 0) result.error = { code: 'SECRET_LEAK_DETECTED', message: 'a secret value was found in a smoke surface' };
    return result;
  } catch (err) {
    result.state = classify(err);
    result.error = safeErrorOf(err);
    return result;
  } finally {
    // Early exits (provider failure, target absent, ...) still get a scan of
    // the sanitized result they return.
    if (result.security === null) {
      const text = JSON.stringify(result);
      const leaked = sensitive.some((s) => s && text.includes(s));
      result.security = { secretLeakDetected: leaked, leakSurfaces: leaked ? ['result'] : [], scannedSurfaces: ['result'], rawDocumentRetained: false };
      if (leaked) {
        result.state = 'BLOCKED_SEMANTIC_VALIDATION';
        result.error = { code: 'SECRET_LEAK_DETECTED', message: 'a secret value was found in a smoke surface' };
      }
    }
    documentText = null;
    if (tempDir) {
      try { rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  }
}
