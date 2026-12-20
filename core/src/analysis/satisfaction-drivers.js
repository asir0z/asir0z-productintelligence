// Deterministic "which star buckets moved?" read — the WHY behind
// rating-trajectory-v1. It compares the five per-star shares of the first
// and last observation that carried an AVAILABLE customer_satisfaction
// metric (whose value now keeps `bucketShares` verbatim). Pure arithmetic
// over numbers already persisted: no evidence re-reading, no AI, no new
// acquisition, no causation or authenticity claim.
//
// "Favorable" is judged from a buyer's read: a growing 1-2 star share is
// unfavorable, a growing 4-5 star share is favorable, the 3-star bucket is
// neutral. The materiality gate is a round rational number stated in
// `method`. Returns null (not a guess) until two observations carry usable
// bucket shares.

export const SATISFACTION_DRIVERS_ID = 'satisfaction-drivers-v1';

// A per-bucket share move of at least 2 percentage points is "material".
const MATERIAL_BUCKET_DELTA = 0.02;

// star -> which movement direction is favorable for a buyer (1 = up is good,
// -1 = up is bad, 0 = neutral).
const BUCKET_EFFECT_SIGN = { 1: -1, 2: -1, 3: 0, 4: 1, 5: 1 };

function round6(n) {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function capitalize(text) {
  return text.length ? text[0].toUpperCase() + text.slice(1) : text;
}

// Normalizes a persisted analysis row ({ generated_at, metrics_json }) or an
// already-parsed shape ({ generatedAt|generated_at, metrics }) — same
// contract as metric-history.js#normalizeEntry.
function normalizeEntry(entry) {
  const generatedAt = entry.generatedAt ?? entry.generated_at ?? null;
  let metrics = entry.metrics;
  if (!Array.isArray(metrics)) {
    try {
      metrics = JSON.parse(entry.metrics_json ?? '[]');
    } catch {
      metrics = [];
    }
  }
  return { generatedAt, metrics: Array.isArray(metrics) ? metrics : [] };
}

function sourceTimeOf(entry) {
  const metric = entry.metrics.find((m) => m && m.key === 'source_freshness');
  const observedAt = metric?.state === 'AVAILABLE' ? metric.value?.observedAt : null;
  if (typeof observedAt !== 'string') return null;
  const time = Date.parse(observedAt);
  return Number.isNaN(time) ? null : time;
}

function bucketSharesOf(entry) {
  const metric = entry.metrics.find((m) => m && m.key === 'customer_satisfaction');
  if (!metric || metric.state !== 'AVAILABLE') return null;
  const raw = metric.value?.bucketShares;
  if (!raw || typeof raw !== 'object') return null;
  const shares = {};
  for (const star of [1, 2, 3, 4, 5]) {
    const value = raw[star] ?? raw[String(star)];
    if (typeof value !== 'number' || value < 0 || value > 1) return null;
    shares[star] = value;
  }
  return shares;
}

function pctStr(share) {
  return `${Math.round(share * 100)}%`;
}

function pctPts(delta) {
  const points = round2(delta * 100);
  return `${points > 0 ? '+' : ''}${points} pts`;
}

// analyses: this listing's deterministic analyses, oldest-first (same
// ordering buildMetricHistory expects). Returns null when fewer than two of
// them carry a usable customer_satisfaction bucket set.
export function assessSatisfactionDrivers({ analyses } = {}) {
  if (!Array.isArray(analyses)) {
    throw new Error('assessSatisfactionDrivers requires an analyses array');
  }

  const observed = analyses
    .map(normalizeEntry)
    .map((entry) => ({ at: entry.generatedAt, shares: bucketSharesOf(entry), sourceTime: sourceTimeOf(entry) }))
    .filter((point) => point.shares !== null);

  if (observed.length < 2) return null;
  const sourceTimes = observed.map((point) => point.sourceTime);
  if (sourceTimes.some((time) => time === null)) return null;
  if (!sourceTimes.every((time, index) => index === 0 || time > sourceTimes[index - 1])) return null;

  const from = observed[0];
  const to = observed[observed.length - 1];

  const buckets = [1, 2, 3, 4, 5].map((star) => {
    const start = from.shares[star];
    const end = to.shares[star];
    const delta = round6(end - start);
    const material = Math.abs(delta) >= MATERIAL_BUCKET_DELTA;
    const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
    const sign = BUCKET_EFFECT_SIGN[star];
    let effect = 'neutral';
    if (material && sign !== 0) {
      effect = (delta > 0 ? sign : -sign) > 0 ? 'favorable' : 'unfavorable';
    }
    return { star, from: start, to: end, delta, direction, material, effect };
  });

  const materialBuckets = buckets.filter((bucket) => bucket.material);
  const headlineBucket = materialBuckets.length
    ? [...materialBuckets].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.star - b.star)[0]
    : null;

  let rationale;
  if (!headlineBucket) {
    rationale = `No individual star bucket shifted by ${Math.round(MATERIAL_BUCKET_DELTA * 100)} points or more across ${observed.length} analyses.`;
  } else {
    const parts = [...materialBuckets]
      .sort((a, b) => a.star - b.star)
      .map(
        (bucket) =>
          `the ${bucket.star}-star share ${bucket.direction === 'up' ? 'grew' : 'fell'} ${pctStr(bucket.from)} → ${pctStr(bucket.to)} (${pctPts(bucket.delta)})`
      );
    rationale = `${capitalize(parts[0])}${parts.length > 1 ? `; ${parts.slice(1).join('; ')}` : ''}.`;
  }

  return {
    driversId: SATISFACTION_DRIVERS_ID,
    observations: observed.length,
    from: { at: from.at, shares: from.shares },
    to: { at: to.at, shares: to.shares },
    buckets,
    headline: headlineBucket
      ? {
          star: headlineBucket.star,
          delta: headlineBucket.delta,
          direction: headlineBucket.direction,
          effect: headlineBucket.effect,
        }
      : null,
    rationale,
    method:
      'satisfaction-drivers-v1: first vs last observation with an AVAILABLE customer_satisfaction and strictly increasing verified source times; per-star share ' +
      'delta, material at >= 0.02 (2 points); 1-2 star up = unfavorable, 4-5 star up = favorable, 3-star neutral; ' +
      'no AI, no causation/authenticity inference',
  };
}
