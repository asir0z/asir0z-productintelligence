// Deterministic "is this listing getting better or worse for buyers?" read,
// computed ENTIRELY from the whole-trajectory series metric-history.js
// already produced — no evidence re-reading, no AI, no new acquisition. It
// judges the listing's own history against itself, not against other
// listings.
//
// Two PRIMARY signals drive the verdict: rating_quality (the aggregate star
// rating) and customer_satisfaction (the 4-5 vs 1-2 star split). review_volume
// rides along as CONTEXT only — more reviews is not "better", it just says how
// much weight the move can bear. Every threshold is a round rational number
// stated in `method`; none is fitted. Returns null (not a guess) until the
// listing has the >= 2 analyses metric-history itself needs; a primary signal
// with fewer than two comparable observations is 'unavailable', never 0.

export const RATING_TRAJECTORY_ID = 'rating-trajectory-v1';

// Minimum net move for a primary signal to count as a real direction — the
// same noise gates history-analyzer.js uses for these keys, so "material"
// means the same thing across the codebase.
const MATERIALITY = {
  rating_quality: 0.1, // stars
  customer_satisfaction: 0.05, // share of ratings
};

const PRIMARY_KEYS = ['rating_quality', 'customer_satisfaction'];
const CONTEXT_KEYS = ['review_volume'];

function round2(n) {
  return Math.round(n * 100) / 100;
}

// One tracked metric-history series -> a compact trajectory signal. `key` is
// passed explicitly so an ABSENT series still yields a signal that names
// itself (assessed: 'unavailable') rather than a null-keyed blank.
function toSignal(key, series, weight) {
  if (!series || series.observations < 2 || series.trend === 'insufficient_data' || !series.netChange) {
    return {
      key,
      label: series?.label ?? null,
      weight,
      assessed: 'unavailable',
      observed: 'unavailable',
      first: series?.first ?? null,
      last: series?.last ?? null,
      unit: series?.unit ?? null,
      netChange: series?.netChange ?? null,
      trend: series?.trend ?? 'insufficient_data',
    };
  }

  const threshold = MATERIALITY[key] ?? 0;
  const material = Math.abs(series.netChange.abs) >= threshold;
  let assessed = 'flat';
  if (material) assessed = series.netChange.direction === 'up' ? 'up' : 'down';
  // The raw signed movement, for display only. `assessed` (gated) alone drives
  // the health verdict, so 82% -> 86% can read "up, below the materiality
  // threshold" instead of a contradictory "flat".
  const observed = series.netChange.abs > 0 ? 'up' : series.netChange.abs < 0 ? 'down' : 'flat';

  return {
    key,
    label: series.label ?? key,
    weight,
    assessed,
    observed,
    first: series.first,
    last: series.last,
    unit: series.unit ?? null,
    netChange: series.netChange,
    trend: series.trend,
  };
}

function pct(unit) {
  return unit === 'ratio';
}

function formatValue(value, unit) {
  if (value === null || value === undefined) return '—';
  if (pct(unit)) return `${Math.round(value * 100)}%`;
  return String(value);
}

function formatNet(signal) {
  const abs = signal.netChange?.abs ?? 0;
  const sign = abs > 0 ? '+' : '';
  if (pct(signal.unit)) return `${sign}${round2(abs * 100)} pts`;
  return `${sign}${abs}${signal.unit ? ` ${signal.unit}` : ''}`;
}

function describe(signal) {
  return `${signal.label} ${formatValue(signal.first, signal.unit)} → ${formatValue(signal.last, signal.unit)} (${formatNet(signal)})`;
}

// metricHistory: the object metric-history.js#buildMetricHistory returns, or
// null. Returns null when there is no history yet, otherwise a
// rating-trajectory-v1 assessment.
export function assessRatingTrajectory({ metricHistory } = {}) {
  if (!metricHistory || !Array.isArray(metricHistory.metrics)) return null;

  const byKey = new Map(metricHistory.metrics.map((m) => [m.key, m]));
  const primary = PRIMARY_KEYS.map((key) => toSignal(key, byKey.get(key), 'primary'));
  const context = CONTEXT_KEYS.map((key) => toSignal(key, byKey.get(key), 'context'));
  const signals = [...primary, ...context];

  const sourceObservations = metricHistory.sourceObservations;
  if (!sourceObservations?.trendEligible) {
    const reason = sourceObservations?.trendIneligibilityReason ?? 'unverified_source_time';
    return {
      trajectoryId: RATING_TRAJECTORY_ID,
      observations: metricHistory.analysisCount,
      spanHours: metricHistory.spanHours ?? null,
      health: 'insufficient_data',
      signals: signals.map((signal) => ({ ...signal, assessed: 'unavailable' })),
      rationale: `No marketplace-trend verdict: source observation times are not independently verified (${reason}).`,
      evidenceStatus: reason,
      method:
        'rating-trajectory-v1: a verdict requires >=2 analyses with known source observation times that are strictly chronologically increasing; ' +
        'otherwise insufficient_data; no AI, no causation/demand inference',
    };
  }

  const usablePrimary = primary.filter((s) => s.assessed !== 'unavailable');
  const ups = usablePrimary.filter((s) => s.assessed === 'up').length;
  const downs = usablePrimary.filter((s) => s.assessed === 'down').length;
  const fluctuating = usablePrimary.some((s) => s.trend === 'fluctuating');

  let health;
  if (usablePrimary.length === 0) health = 'insufficient_data';
  else if (ups >= 1 && downs >= 1) health = 'volatile'; // the primary signals disagree
  else if (downs >= 1) health = 'eroding';
  else if (ups >= 1) health = 'improving';
  else if (fluctuating) health = 'volatile'; // moved around, no net direction
  else health = 'stable';

  const primaryDesc = usablePrimary.map(describe);
  const spanClause =
    metricHistory.spanHours !== null && metricHistory.spanHours !== undefined
      ? ` over ${metricHistory.analysisCount} analyses spanning ${metricHistory.spanHours}h`
      : ` over ${metricHistory.analysisCount} analyses`;

  let rationale;
  if (health === 'insufficient_data') {
    rationale = 'Neither the aggregate rating nor customer satisfaction has two comparable analyses yet.';
  } else {
    const verb =
      health === 'improving'
        ? 'improved'
        : health === 'eroding'
          ? 'declined'
          : health === 'volatile'
            ? 'moved without a clear net direction'
            : 'held roughly steady';
    rationale = `${primaryDesc.join('; ')} — ${verb}${spanClause}.`;
  }

  return {
    trajectoryId: RATING_TRAJECTORY_ID,
    observations: metricHistory.analysisCount,
    spanHours: metricHistory.spanHours ?? null,
    health,
    signals,
    rationale,
    evidenceStatus: 'verified_chronological_source_times',
    method:
      'rating-trajectory-v1: primary signals rating_quality (material >=0.1 star net) and customer_satisfaction ' +
      '(material >=0.05 share net); improving = >=1 up & 0 down, eroding = >=1 down & 0 up, volatile = primaries ' +
      'disagree or a primary fluctuated with no net move, stable = all flat, insufficient_data = <2 comparable ' +
      'analyses; review_volume is context only and never changes the verdict; no AI, no causation/demand inference',
  };
}
