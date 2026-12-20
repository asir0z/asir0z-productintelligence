import { ConnectorError } from '../errors.js';
import { assessCaptureFreshness, resolveCaptureTtlHours, CAPTURE_TTL_ENV } from './capture-freshness.js';
import { resolveNewRunBudget, countListedRunsInWindow, NEW_RUN_BUDGET_ENV } from './new-run-budget.js';

const DEFAULT_ACTOR_ID = 'BG3WDrGdteHgZgbPK'; // junglee/amazon-crawler, "Amazon Product Scraper"
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_REVIEWS = 5; // PKG-03 goal is schema validation, not dataset collection — see Section 9
const MIN_RUN_LIST_LIMIT = 5; // the reuse lookup has always read the 5 newest runs

// In-flight acquisitions of this process, keyed by marketplace:ASIN (O1 G3).
// Every request builds its own source, so this lives at module level:
// concurrent requests for the same product share one acquisition (its result
// or its error) instead of starting duplicate billable runs. An entry is
// removed as soon as its acquisition settles.
const inFlight = new Map();

export function inFlightAcquisitionCount() {
  return inFlight.size;
}

function acquisitionKey(identity) {
  const asin = typeof identity?.asin === 'string' ? identity.asin.trim().toUpperCase() : '';
  return asin ? `${identity.marketplace ?? 'UNKNOWN'}:${asin}` : null;
}

// Live Apify-backed source. Built on Node's built-in fetch — no SDK, no HTTP
// library, matching PKG-02's zero-new-dependency default. Never normalizes,
// never touches SQLite, never knows about Telegram/TUI (see marketplace-connector.js).
//
// config.token: read from configuration by the caller (e.g. process.env.APIFY_TOKEN),
// never hardcoded and never embedded in an error message/detail object.
export function createApifyAmazonSource(config = {}) {
  const token = config.token ?? null;
  const actorId = config.actorId ?? DEFAULT_ACTOR_ID;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxReviews = config.maxReviews ?? DEFAULT_MAX_REVIEWS;
  const fetchImpl = config.fetchImpl ?? fetch; // injectable for offline tests
  // Freshness policy for reused runs (capture-freshness.js). Throws on an
  // invalid configured TTL rather than silently using the default.
  const captureTtlHours = config.captureTtlHours ?? resolveCaptureTtlHours(process.env[CAPTURE_TTL_ENV]);
  const clock = config.now ?? (() => new Date()); // injectable for offline tests
  // Rolling 24h new-run budget (new-run-budget.js). Throws on an invalid
  // configured value rather than silently using the default.
  const newRunBudget = resolveNewRunBudget(config.newRunBudget ?? process.env[NEW_RUN_BUDGET_ENV]);
  // One run-list read must cover both the reuse lookup and the budget count.
  const runListLimit = Math.min(1000, Math.max(MIN_RUN_LIST_LIMIT, newRunBudget));

  function requireToken() {
    if (!token) {
      throw new ConnectorError(
        'AUTH_REQUIRED',
        'APIFY_TOKEN is not configured — no live Apify request was made.',
        { actorId }
      );
    }
  }

  async function apiRequest(path, { method = 'GET', body } = {}) {
    const url = `https://api.apify.com/v2${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // Network/timeout failure — never include the token-bearing URL.
      throw new ConnectorError('ACQUISITION_FAILED', `Apify request failed: ${err.message}`, { actorId, path });
    }

    if (response.status === 401 || response.status === 403) {
      throw new ConnectorError('AUTH_REQUIRED', 'Apify rejected the configured token.', {
        actorId,
        status: response.status,
      });
    }
    if (response.status === 429) {
      throw new ConnectorError('RATE_LIMITED', 'Apify rate-limited this request.', { actorId, status: 429 });
    }
    if (!response.ok) {
      throw new ConnectorError('ACQUISITION_FAILED', `Apify returned HTTP ${response.status}.`, {
        actorId,
        status: response.status,
      });
    }

    try {
      return await response.json();
    } catch (err) {
      throw new ConnectorError('PAYLOAD_INVALID', `Apify response was not valid JSON: ${err.message}`, { actorId });
    }
  }

  // GET the actor's newest runs (newest first). Free and read-only; the one
  // listing request each acquisition makes (reuse lookup + budget count).
  async function listRuns() {
    requireToken();
    return apiRequest(`/acts/${actorId}/runs?desc=true&limit=${runListLimit}`);
  }

  function mostRecentSucceeded(runList) {
    const items = Array.isArray(runList?.data?.items) ? runList.data.items : [];
    return items.find((run) => run?.status === 'SUCCEEDED') ?? null;
  }

  // G4: refuse a new run when the rolling 24h budget is spent, or when the
  // run list cannot prove it is not. Same error family the request would
  // otherwise get (STALE_CAPTURE when only a stale capture exists, else
  // NO_REUSABLE_CAPTURE), with details.reason saying why no run was started.
  function assertNewRunBudget(runList, identity, staleRun) {
    const window = countListedRunsInWindow(runList?.data, clock(), newRunBudget);
    if (window.reliable && window.count < newRunBudget) return;
    const reason = window.reliable ? 'new_run_budget_exhausted' : 'new_run_budget_unverifiable';
    const budget = {
      reason,
      newRunBudget,
      windowHours: 24,
      ...(window.reliable ? { runsInWindow: window.count } : { detail: window.reason }),
    };
    const message = window.reliable
      ? `The rolling 24h new-run budget is spent (${window.count} runs started, budget ${newRunBudget}); no new run was started.`
      : `The actor run list could not be read reliably (${window.reason}); no new run was started.`;
    if (staleRun) {
      const { freshness } = staleRun;
      throw new ConnectorError('STALE_CAPTURE', `The only reusable capture of this product is not fresh (${freshness.reason}). ${message}`, {
        actorId,
        asin: identity?.asin ?? null,
        runId: staleRun.runId,
        freshnessState: freshness.state,
        runStartedAt: freshness.runStartedAt,
        ageHours: freshness.ageHours,
        ttlHours: freshness.ttlHours,
        ...budget,
      });
    }
    throw new ConnectorError('NO_REUSABLE_CAPTURE', `No reusable completed run holds this exact product. ${message}`, {
      actorId,
      asin: identity?.asin ?? null,
      ...budget,
    });
  }

  // options.preferExisting (default true): try a recent completed run's
  // dataset before starting a new (billable) one.
  // options.allowNewRun (default false): PKG-03 never starts a new run
  // implicitly — the caller must opt in explicitly after cost approval.
  // A reusable run is only used while fresh (captureTtlHours). A stale or
  // unknown-age run holding this product is a STALE_CAPTURE failure, unless
  // allowNewRun permits replacing it with a new run — and even then only
  // within the rolling 24h new-run budget.
  async function acquire(identity, options) {
    const preferExisting = options.preferExisting ?? true;
    const allowNewRun = options.allowNewRun ?? false;

    // Cached/existing-only configuration (the Lagrange real-product path and
    // the PKG-03 CLI default): no token means there is no way to reach any
    // reusable capture at all, which for this caller is simply "no data
    // available yet" — not an auth failure to fix. Only the explicit
    // new-run path genuinely *needs* a token, so it still reports
    // AUTH_REQUIRED.
    if (!token) {
      if (preferExisting && !allowNewRun) {
        throw new ConnectorError(
          'NO_REUSABLE_CAPTURE',
          'No locally cached capture exists for this product and no provider token is configured to ' +
            'look for a reusable completed run — nothing to analyze without a new (billable) acquisition.',
          { actorId, asin: identity?.asin ?? null }
        );
      }
      requireToken();
    }

    let runList;
    let staleRun = null;
    if (preferExisting) {
      runList = await listRuns();
      const recentRun = mostRecentSucceeded(runList);
      if (recentRun?.defaultDatasetId) {
        const items = await source.getDatasetItems(recentRun.defaultDatasetId);
        // Only reuse a dataset item that is genuinely THIS product. A recent
        // completed run can be for an entirely different ASIN (or hold many
        // products); returning items[0] blindly would persist another
        // listing's price/rating/reviews under the requested ASIN. Match on
        // the raw payload's own `asin` field, case-insensitively.
        const match = Array.isArray(items)
          ? items.find(
              (item) =>
                item &&
                typeof item.asin === 'string' &&
                item.asin.toUpperCase() === String(identity?.asin ?? '').toUpperCase()
            )
          : null;
        if (match) {
          const freshness = assessCaptureFreshness(recentRun, { ttlHours: captureTtlHours, now: clock() });
          if (freshness.state === 'fresh') {
            return {
              rawPayload: match,
              provenance: {
                sourceReference: `apify:run:${recentRun.id}/dataset:${recentRun.defaultDatasetId}`,
                actorId,
                runId: recentRun.id,
                datasetId: recentRun.defaultDatasetId,
                reused: true,
                captureFreshness: freshness,
              },
            };
          }
          staleRun = { runId: recentRun.id, freshness };
        }
      }
    }

    if (staleRun && !allowNewRun) {
      const { freshness } = staleRun;
      throw new ConnectorError(
        'STALE_CAPTURE',
        `The only reusable capture of this product is not fresh (${freshness.reason}), and starting a ` +
          'new run requires options.allowNewRun (cost approval). Stale data is not reported as current.',
        {
          actorId,
          asin: identity?.asin ?? null,
          runId: staleRun.runId,
          freshnessState: freshness.state,
          runStartedAt: freshness.runStartedAt,
          ageHours: freshness.ageHours,
          ttlHours: freshness.ttlHours,
        }
      );
    }

    if (!allowNewRun) {
      throw new ConnectorError(
        'NO_REUSABLE_CAPTURE',
        'No reusable completed run holds this exact product, and starting a new run requires ' +
          'options.allowNewRun (cost approval) — see core/src/connectors/amazon/README.md.',
        { actorId, asin: identity?.asin ?? null }
      );
    }

    // G4: the reuse lookup's run list doubles as the budget read; without a
    // reuse lookup, exactly one listing request is made here.
    assertNewRunBudget(runList ?? (await listRuns()), identity, staleRun);

    const input = {
      categoryOrProductUrls: [{ url: identity.canonicalUrl ?? `https://www.amazon.com/dp/${identity.asin}` }],
      maxReviews,
    };
    const items = await source.runSyncGetDatasetItems(input);
    if (!Array.isArray(items) || items.length === 0) {
      throw new ConnectorError('PAYLOAD_INVALID', 'Apify run returned an empty dataset.', { actorId });
    }

    return {
      rawPayload: items[0],
      provenance: {
        sourceReference: `apify:actor:${actorId}`,
        actorId,
        reused: false,
        ...(staleRun ? { replacedStaleRunId: staleRun.runId } : {}),
      },
    };
  }

  const source = {
    // Lists recent runs for the configured actor; returns the most recent
    // COMPLETED run summary, or null if none exist. Still requires a token —
    // there is no credential-free way to check for reusable existing runs.
    async findRecentRun() {
      return mostRecentSucceeded(await listRuns());
    },

    async getDatasetItems(datasetId) {
      requireToken();
      return apiRequest(`/datasets/${datasetId}/items`);
    },

    // Starts a new actor run and waits (up to timeoutMs) for the resulting
    // dataset items in one call. This is the potentially billable path.
    async runSyncGetDatasetItems(input) {
      requireToken();
      return apiRequest(`/acts/${actorId}/run-sync-get-dataset-items`, { method: 'POST', body: input });
    },

    // fetch(identity, options) -> { rawPayload, provenance } — the shape
    // every AmazonSource must fulfil (see fixture-source.js). See acquire()
    // for options. G3: concurrent fetches of the same marketplace:ASIN in
    // this process share one in-flight acquisition. A reuse-only request may
    // join any in-flight acquisition; a request allowed to start a new run
    // only joins one that is too (a reuse-only lookup's "nothing reusable"
    // answer is not its answer), otherwise it waits for that lookup to settle.
    async fetch(identity, options = {}) {
      const key = acquisitionKey(identity);
      if (!key) return acquire(identity, options);
      const allowNewRun = options.allowNewRun ?? false;
      for (let current = inFlight.get(key); current; current = inFlight.get(key)) {
        if (current.allowNewRun || !allowNewRun) {
          // Each joiner gets its own copy, so one report's processing can
          // never alter another's payload.
          return current.promise.then((result) => structuredClone(result));
        }
        await current.promise.catch(() => {});
      }
      const entry = { allowNewRun, promise: null };
      entry.promise = acquire(identity, options).finally(() => {
        if (inFlight.get(key) === entry) inFlight.delete(key);
      });
      inFlight.set(key, entry);
      return entry.promise;
    },
  };
  return source;
}
