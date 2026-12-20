// Explicit freshness policy for reusing an already-completed provider run.
//
// A reused Apify run can be days old; without a gate its data would be
// analyzed and reported as if it described the listing today. The decision is
// made from the run's own timestamps against an explicit TTL, never from the
// local ingestion time. It is deliberately conservative: the actor observed
// the product somewhere between the run's startedAt and finishedAt, so the run
// only counts as fresh when even its startedAt is within the TTL. A missing,
// malformed or future startedAt means the age is unknown, which is never
// treated as fresh.
//
// This gates acquisition only. It is NOT a per-product observation time and is
// not fed into the analyzer's source_freshness metric (see README.md,
// "Observation time and freshness").

export const DEFAULT_CAPTURE_TTL_HOURS = 24;
export const CAPTURE_TTL_ENV = 'PI_CORE_CAPTURE_TTL_HOURS';

// TTL in hours from configuration (e.g. process.env.PI_CORE_CAPTURE_TTL_HOURS).
// Unset or blank -> the 24h default. Anything that is not a positive finite
// number throws: a mistyped policy must fail loudly, not silently fall back.
export function resolveCaptureTtlHours(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_CAPTURE_TTL_HOURS;
  const text = String(raw).trim();
  const hours = Number(text);
  if (!/^\d+(\.\d+)?$/.test(text) || !Number.isFinite(hours) || hours <= 0) {
    throw new Error(`${CAPTURE_TTL_ENV} must be a positive number of hours, got "${text}"`);
  }
  return hours;
}

// run: an Apify run summary ({ startedAt, finishedAt, ... }).
// Returns { state: 'fresh'|'stale'|'unknown', ttlHours, runStartedAt,
// runFinishedAt, ageHours, reason } — ageHours measured from startedAt.
export function assessCaptureFreshness(run, { ttlHours, now = new Date() } = {}) {
  const runStartedAt = typeof run?.startedAt === 'string' ? run.startedAt : null;
  const runFinishedAt = typeof run?.finishedAt === 'string' ? run.finishedAt : null;
  const base = { ttlHours, runStartedAt, runFinishedAt };
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const startedMs = runStartedAt ? Date.parse(runStartedAt) : NaN;

  if (Number.isNaN(startedMs)) {
    return { ...base, state: 'unknown', ageHours: null, reason: 'run start time is missing or malformed' };
  }
  if (startedMs > nowMs) {
    return { ...base, state: 'unknown', ageHours: null, reason: 'run start time is in the future' };
  }
  const ageHours = Math.round(((nowMs - startedMs) / 3_600_000) * 100) / 100;
  if (nowMs - startedMs <= ttlHours * 3_600_000) {
    return { ...base, state: 'fresh', ageHours, reason: `run started ${ageHours}h ago, within the ${ttlHours}h TTL` };
  }
  return { ...base, state: 'stale', ageHours, reason: `run started ${ageHours}h ago, older than the ${ttlHours}h TTL` };
}
