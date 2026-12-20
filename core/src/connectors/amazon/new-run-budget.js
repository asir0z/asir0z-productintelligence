// Rolling 24h budget for NEW (billable) actor runs (O1 G4).
//
// Before a new run is started, the actor's run list is read once and every
// run whose startedAt falls in the previous 24 hours is counted — whatever
// its status (SUCCEEDED, FAILED, TIMED-OUT, ABORTED) and whoever started it
// (this process, another process, a manual console run). At or above the
// budget no new run is started.
//
// Fail closed: if the run list cannot be read reliably (not an array, or a
// run without a parseable startedAt) the budget is treated as unverifiable
// and no new run is started either.

export const DEFAULT_NEW_RUN_BUDGET = 5;
export const NEW_RUN_BUDGET_ENV = 'PI_CORE_APIFY_NEW_RUN_BUDGET_24H';
export const NEW_RUN_WINDOW_MS = 24 * 60 * 60 * 1000;

// Budget from configuration (e.g. process.env.PI_CORE_APIFY_NEW_RUN_BUDGET_24H).
// Unset or blank -> 5. Anything that is not a positive integer throws: a
// mistyped spending limit must fail loudly, never be coerced.
export function resolveNewRunBudget(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_NEW_RUN_BUDGET;
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw > 0) return raw;
    throw new Error(`${NEW_RUN_BUDGET_ENV} must be a positive integer, got ${raw}`);
  }
  const text = String(raw).trim();
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new Error(`${NEW_RUN_BUDGET_ENV} must be a positive integer, got "${text}"`);
  }
  return Number(text);
}

// items: the actor run list (newest first), now: Date.
// Returns { reliable: true, count } or { reliable: false, reason }.
export function countRunsInWindow(items, now) {
  if (!Array.isArray(items)) return { reliable: false, reason: 'run list is not an array' };
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return { reliable: false, reason: 'invalid budget clock' };
  let previous = Infinity;
  let count = 0;
  for (const run of items) {
    const startedMs = typeof run?.startedAt === 'string' ? Date.parse(run.startedAt) : NaN;
    if (Number.isNaN(startedMs)) return { reliable: false, reason: 'a run has no parseable startedAt' };
    if (startedMs > previous) return { reliable: false, reason: 'run list is not newest first' };
    previous = startedMs;
    // A future start (clock skew) is counted: it can only make the budget stricter.
    if (startedMs > nowMs - NEW_RUN_WINDOW_MS) count += 1;
  }
  return { reliable: true, count };
}

// Validate the documented actor-list pagination envelope before authorizing
// spending. A page may prove exhaustion without reading every older run; an
// incomplete page wholly inside the window cannot prove remaining capacity.
// https://docs.apify.com/api/v2/actors-runs-get
export function countListedRunsInWindow(data, now, budget) {
  const invalid = (reason) => ({ reliable: false, reason });
  if (!data || !Array.isArray(data.items)) return invalid('run list is not an array');
  const { items, total, offset, limit, count, desc } = data;
  if (offset !== 0 || desc !== true || !Number.isSafeInteger(total) || total < 0 ||
      !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(count) ||
      count !== items.length || count > limit || count > total ||
      count !== Math.min(total, limit)) return invalid('inconsistent run-list pagination');
  const window = countRunsInWindow(items, now);
  if (!window.reliable || window.count >= budget) return window;
  if (total > count && window.count === count) return invalid('run-list page does not cover the budget window');
  return window;
}
