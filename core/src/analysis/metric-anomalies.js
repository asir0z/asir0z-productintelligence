// Deterministic anomaly flags over a listing's metric history. Pure
// computation on top of metric-history.js — no evidence re-reading, no AI, no
// clock, no acquisition. "Basic anomaly detection" is a deterministic-first
// responsibility (docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md §15).
//
// Anomalies are judged on SOURCE OBSERVATIONS, not on analyses. An analysis
// may reuse a cached capture, so two analyses can describe the same
// marketplace moment; counting them twice would invent a "step". Each
// tracked metric is therefore re-keyed by the source_freshness observedAt of
// the analysis that carried it:
//   - analyses sharing an observedAt with the same value collapse into one
//     observation;
//   - the same observedAt with different values is a data conflict, so that
//     metric is not judged at all ('conflicting_observations');
//   - any point without a known source time means the metric is not judged
//     ('unknown_source_time');
//   - observations are ordered by observedAt, so an analysis that re-read an
//     older capture later can never masquerade as the newest observation.
// Currency and BSR-category comparability come from metric-history.js (only
// `comparable` points are used; BSR is judged inside the current contiguous
// same-category segment only). Too few observations yields
// 'insufficient_data' and no anomaly — never a guess.
//
// Every threshold is a round number stated in THRESHOLDS and in `method`;
// none is fitted to data.

import { buildMetricHistory } from './metric-history.js';

export const METRIC_ANOMALIES_ID = 'metric-anomalies-v1';

export const THRESHOLDS = deepFreeze({
  // Latest price below the minimum of >= 2 earlier observations by >= 2%
  // (the same 2% price materiality history-analyzer.js uses).
  price_all_time_low: { minPriorObservations: 2, minBelowPriorMinPct: 2 },
  // One observation-to-observation price move of >= 15% either way.
  price_sudden_change: { minAbsPct: 15 },
  // Aggregate rating down >= 0.3 stars between consecutive observations
  // (three display steps; history-analyzer's 0.1 is "material", not "anomalous").
  rating_drop: { minDropStars: 0.3 },
  // Review count up >= 25 reviews AND >= 20%; with >= 2 earlier growth steps,
  // the per-day growth rate must also be >= 3x their median per-day rate, so
  // a steadily fast-growing listing is not flagged on every capture.
  review_count_jump: { minAbs: 25, minPct: 20, baselineMultiple: 3, minBaselineSteps: 2 },
  // Review count is cumulative; a drop of >= 10 reviews AND >= 5% is unusual
  // (removed or merged reviews) and is reported without a buyer verdict.
  review_count_decrease: { minAbs: 10, minPct: 5 },
  // BSR is ordinal and heavy-tailed, so it is judged by ratio: rank at least
  // doubled (worse) or at least halved (better), and moved >= 10 positions.
  bsr_shift: { minRatio: 2, minAbsRanks: 10 },
});

function deepFreeze(object) {
  for (const value of Object.values(object)) Object.freeze(value);
  return Object.freeze(object);
}

// type -> the metric-history series it is evaluated on, and the observations
// it needs before it can say anything.
const CHECKS = [
  { type: 'price_all_time_low', metricKey: 'price_observation', minObservations: 3 },
  { type: 'price_sudden_change', metricKey: 'price_observation', minObservations: 2 },
  { type: 'rating_drop', metricKey: 'rating_quality', minObservations: 2 },
  { type: 'review_count_jump', metricKey: 'review_volume', minObservations: 2 },
  { type: 'review_count_decrease', metricKey: 'review_volume', minObservations: 2 },
  { type: 'bsr_shift', metricKey: 'category_rank', minObservations: 2 },
];

// Series whose comparability is a contiguous SEGMENT (BSR: one category).
// metric-history marks the current segment in analysis order; here it is
// re-cut in source-observation order, so an observation from another category
// that falls between two same-category observations still separates them.
const SEGMENTED_KEYS = new Set(['category_rank']);

// Thresholds are inclusive and compared on unrounded values; the tolerance
// only absorbs IEEE 754 noise (4.6 - 4.3 === 0.2999999999999998).
const EPSILON = 1e-9;

function reaches(value, threshold) {
  return value >= threshold - EPSILON;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function rawPct(from, to) {
  return from === 0 ? null : ((to - from) / Math.abs(from)) * 100;
}

function pctChange(from, to) {
  const pct = rawPct(from, to);
  return pct === null ? null : round2(pct);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function parseMetrics(entry) {
  if (Array.isArray(entry.metrics)) return entry.metrics;
  try {
    const parsed = JSON.parse(entry.metrics_json ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// analysisId -> source observedAt (ISO string) for every analysis whose
// source_freshness is AVAILABLE with a parseable observedAt. Analyses with no
// id, or ids that repeat, cannot be mapped back from metric-history points and
// are left out (their points then count as unknown source time).
function observedAtByAnalysisId(analyses) {
  const map = new Map();
  const seen = new Set();
  const duplicated = new Set();
  for (const entry of analyses) {
    const id = entry.analysisId ?? entry.id ?? null;
    if (id === null) continue;
    if (seen.has(id)) duplicated.add(id);
    seen.add(id);
    const freshness = parseMetrics(entry).find((m) => m && m.key === 'source_freshness');
    const observedAt = freshness?.state === 'AVAILABLE' ? freshness.value?.observedAt : null;
    if (typeof observedAt === 'string' && !Number.isNaN(Date.parse(observedAt))) map.set(id, observedAt);
  }
  for (const id of duplicated) map.delete(id);
  return map;
}

// One metric-history series -> chronologically ordered, de-duplicated source
// observations, or a reason it cannot be judged. For a segmented series every
// valued point (any category) is placed in source time first, and only the
// trailing run of current-segment observations is kept.
function observationSeries(series, observedAtById, segmented) {
  if (!series) return { status: 'unavailable', points: [] };
  const valued = series.points.filter(
    (p) => typeof p.value === 'number' && Number.isFinite(p.value) && (segmented || p.comparable)
  );
  if (!valued.some((p) => p.comparable)) return { status: 'unavailable', points: [] };

  const byTime = new Map();
  for (const point of valued) {
    const observedAt = observedAtById.get(point.analysisId);
    if (!observedAt) return { status: 'unknown_source_time', points: [] };
    const t = Date.parse(observedAt);
    const unit = point.unit ?? series.unit ?? null;
    const comparable = Boolean(point.comparable);
    const existing = byTime.get(t);
    if (existing) {
      if (existing.value !== point.value || existing.unit !== unit || existing.comparable !== comparable) {
        return { status: 'conflicting_observations', points: [] };
      }
      existing.analysisIds.push(point.analysisId);
    } else {
      byTime.set(t, { t, observedAt, value: point.value, unit, comparable, analysisIds: [point.analysisId] });
    }
  }
  const ordered = [...byTime.values()].sort((a, b) => a.t - b.t);
  if (!segmented) return { status: 'ok', points: ordered };
  let start = ordered.length;
  while (start > 0 && ordered[start - 1].comparable) start -= 1;
  return { status: 'ok', points: ordered.slice(start) };
}

function anomaly(check, { prev, curr, latest, direction, favorable, change, rule, summary }) {
  return {
    type: check.type,
    metricKey: check.metricKey,
    direction,
    favorable,
    observedAt: curr.observedAt,
    analysisId: curr.analysisIds[curr.analysisIds.length - 1],
    previous: { value: prev.value, observedAt: prev.observedAt },
    current: { value: curr.value, observedAt: curr.observedAt },
    change,
    unit: curr.unit ?? null,
    latest,
    rule,
    summary,
  };
}

function steps(points) {
  const out = [];
  for (let i = 1; i < points.length; i += 1) {
    out.push({ prev: points[i - 1], curr: points[i], latest: i === points.length - 1, index: i });
  }
  return out;
}

const DETECTORS = {
  price_all_time_low(check, points) {
    const t = THRESHOLDS.price_all_time_low;
    const curr = points[points.length - 1];
    const prior = points.slice(0, -1);
    if (prior.length < t.minPriorObservations) return [];
    const priorMin = prior.reduce((best, p) => (p.value < best.value ? p : best), prior[0]);
    if (!(priorMin.value > 0) || !(curr.value < priorMin.value)) return [];
    const rawBelowPct = ((priorMin.value - curr.value) / priorMin.value) * 100;
    if (!reaches(rawBelowPct, t.minBelowPriorMinPct)) return [];
    const belowPct = round2(rawBelowPct);
    return [
      anomaly(check, {
        prev: priorMin,
        curr,
        latest: true,
        direction: 'down',
        favorable: true,
        change: { abs: round2(curr.value - priorMin.value), pct: -belowPct },
        rule: `latest price >= ${t.minBelowPriorMinPct}% below the minimum of ${prior.length} earlier observations`,
        summary: `Price ${curr.value}${curr.unit ? ` ${curr.unit}` : ''} is a new low, ${belowPct}% below the previous minimum ${priorMin.value}.`,
      }),
    ];
  },

  price_sudden_change(check, points) {
    const t = THRESHOLDS.price_sudden_change;
    return steps(points).flatMap(({ prev, curr, latest }) => {
      const raw = rawPct(prev.value, curr.value);
      if (raw === null || !reaches(Math.abs(raw), t.minAbsPct)) return [];
      const pct = round2(raw);
      const direction = pct > 0 ? 'up' : 'down';
      return [
        anomaly(check, {
          prev,
          curr,
          latest,
          direction,
          favorable: direction === 'down',
          change: { abs: round2(curr.value - prev.value), pct },
          rule: `price moved >= ${t.minAbsPct}% between consecutive observations`,
          summary: `Price ${direction === 'up' ? 'rose' : 'fell'} ${Math.abs(pct)}% (${prev.value} → ${curr.value}).`,
        }),
      ];
    });
  },

  rating_drop(check, points) {
    const t = THRESHOLDS.rating_drop;
    return steps(points).flatMap(({ prev, curr, latest }) => {
      if (!reaches(prev.value - curr.value, t.minDropStars)) return [];
      const drop = round2(prev.value - curr.value);
      return [
        anomaly(check, {
          prev,
          curr,
          latest,
          direction: 'down',
          favorable: false,
          change: { abs: -drop, pct: pctChange(prev.value, curr.value) },
          rule: `rating fell >= ${t.minDropStars} stars between consecutive observations`,
          summary: `Rating dropped ${drop} stars (${prev.value} → ${curr.value}).`,
        }),
      ];
    });
  },

  review_count_jump(check, points) {
    const t = THRESHOLDS.review_count_jump;
    const all = steps(points);
    return all.flatMap(({ prev, curr, latest, index }) => {
      const abs = curr.value - prev.value;
      const raw = rawPct(prev.value, curr.value);
      if (prev.value <= 0 || raw === null || !reaches(abs, t.minAbs) || !reaches(raw, t.minPct)) return [];
      const pct = round2(raw);
      const rate = abs / ((curr.t - prev.t) / DAY_MS);
      const earlier = all.slice(0, index - 1).map((s) => Math.max(0, s.curr.value - s.prev.value) / ((s.curr.t - s.prev.t) / DAY_MS));
      let baseline = null;
      if (earlier.length >= t.minBaselineSteps) {
        baseline = round2(median(earlier));
        if (rate < t.baselineMultiple * Math.max(baseline, 1)) return [];
      }
      return [
        anomaly(check, {
          prev,
          curr,
          latest,
          direction: 'up',
          favorable: null,
          change: { abs, pct, perDay: round2(rate), baselinePerDay: baseline },
          rule:
            `review count rose >= ${t.minAbs} and >= ${t.minPct}%` +
            (baseline === null ? '' : `, at >= ${t.baselineMultiple}x the median earlier per-day growth`),
          summary:
            `Review count jumped by ${abs} (+${pct}%, ${prev.value} → ${curr.value})` +
            (baseline === null ? '.' : `, ${round2(rate)}/day vs a ${baseline}/day baseline.`),
        }),
      ];
    });
  },

  review_count_decrease(check, points) {
    const t = THRESHOLDS.review_count_decrease;
    return steps(points).flatMap(({ prev, curr, latest }) => {
      const abs = curr.value - prev.value;
      const raw = rawPct(prev.value, curr.value);
      if (raw === null || !reaches(-abs, t.minAbs) || !reaches(-raw, t.minPct)) return [];
      const pct = round2(raw);
      return [
        anomaly(check, {
          prev,
          curr,
          latest,
          direction: 'down',
          favorable: null,
          change: { abs, pct },
          rule: `cumulative review count fell >= ${t.minAbs} and >= ${t.minPct}%`,
          summary: `Review count fell by ${-abs} (${pct}%, ${prev.value} → ${curr.value}); reviews may have been removed or merged.`,
        }),
      ];
    });
  },

  bsr_shift(check, points) {
    const t = THRESHOLDS.bsr_shift;
    return steps(points).flatMap(({ prev, curr, latest }) => {
      const ratio = round2(curr.value / prev.value);
      const moved = Math.abs(curr.value - prev.value);
      const worse = curr.value / prev.value >= t.minRatio;
      const better = curr.value / prev.value <= 1 / t.minRatio;
      if (moved < t.minAbsRanks || (!worse && !better)) return [];
      // A larger rank number is a WORSE standing.
      const direction = worse ? 'up' : 'down';
      return [
        anomaly(check, {
          prev,
          curr,
          latest,
          direction,
          favorable: direction === 'down',
          change: { abs: curr.value - prev.value, pct: pctChange(prev.value, curr.value), ratio },
          rule: `BSR rank changed by a factor of >= ${t.minRatio} and >= ${t.minAbsRanks} positions within one category`,
          summary: `Best Sellers Rank ${worse ? 'worsened' : 'improved'} from #${prev.value} to #${curr.value} in ${curr.unit ?? 'its category'} (x${ratio}).`,
        }),
      ];
    });
  },
};

const METHOD =
  'metric-anomalies-v1: evaluated per source observation (source_freshness observedAt; repeated captures collapse, ' +
  'conflicting repeats and unknown times are not judged; ordered by observedAt). ' +
  `price_all_time_low: latest >= ${THRESHOLDS.price_all_time_low.minBelowPriorMinPct}% below min of >= ${THRESHOLDS.price_all_time_low.minPriorObservations} earlier; ` +
  `price_sudden_change: >= ${THRESHOLDS.price_sudden_change.minAbsPct}% step; ` +
  `rating_drop: >= ${THRESHOLDS.rating_drop.minDropStars} star step down; ` +
  `review_count_jump: >= ${THRESHOLDS.review_count_jump.minAbs} and >= ${THRESHOLDS.review_count_jump.minPct}% step, and >= ${THRESHOLDS.review_count_jump.baselineMultiple}x median earlier per-day growth when >= ${THRESHOLDS.review_count_jump.minBaselineSteps} earlier steps exist; ` +
  `review_count_decrease: >= ${THRESHOLDS.review_count_decrease.minAbs} and >= ${THRESHOLDS.review_count_decrease.minPct}% step down; ` +
  `bsr_shift: rank ratio >= ${THRESHOLDS.bsr_shift.minRatio} or <= 1/${THRESHOLDS.bsr_shift.minRatio} and >= ${THRESHOLDS.bsr_shift.minAbsRanks} positions, latest same-category run in source-observation order only; ` +
  'thresholds inclusive on unrounded values; ' +
  'currency/category comparability from metric-history-v1; no AI, no causation inference';

// analyses: the same input buildMetricHistory takes (persisted rows or parsed
// shapes, any order). Returns null when there is no history (< 2 analyses),
// otherwise a metric-anomalies-v1 result.
export function detectMetricAnomalies({ analyses } = {}) {
  if (!Array.isArray(analyses)) {
    throw new Error('detectMetricAnomalies requires an analyses array');
  }
  const history = buildMetricHistory({ analyses });
  if (!history) return null;

  const observedAtById = observedAtByAnalysisId(analyses);
  const seriesByKey = new Map(history.metrics.map((m) => [m.key, m]));
  const observationCache = new Map();
  const checks = [];
  const anomalies = [];

  for (const check of CHECKS) {
    if (!observationCache.has(check.metricKey)) {
      observationCache.set(
        check.metricKey,
        observationSeries(seriesByKey.get(check.metricKey), observedAtById, SEGMENTED_KEYS.has(check.metricKey))
      );
    }
    const { status, points } = observationCache.get(check.metricKey);
    let checkStatus = status;
    let found = [];
    if (status === 'ok') {
      if (points.length < check.minObservations) checkStatus = 'insufficient_data';
      else {
        checkStatus = 'evaluated';
        found = DETECTORS[check.type](check, points);
      }
    }
    checks.push({
      type: check.type,
      metricKey: check.metricKey,
      status: checkStatus,
      observations: points.length,
      requiredObservations: check.minObservations,
      anomalyCount: found.length,
    });
    anomalies.push(...found);
  }

  const typeOrder = new Map(CHECKS.map((c, i) => [c.type, i]));
  anomalies.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt) || typeOrder.get(a.type) - typeOrder.get(b.type));

  return {
    anomaliesId: METRIC_ANOMALIES_ID,
    analysisCount: history.analysisCount,
    status: checks.some((c) => c.status === 'evaluated') ? 'evaluated' : 'insufficient_data',
    anomalyCount: anomalies.length,
    latestAnomalyCount: anomalies.filter((a) => a.latest).length,
    anomalies,
    checks,
    thresholds: THRESHOLDS,
    method: METHOD,
  };
}

// The shape every API response carries (saved-report, report, history). Kept
// lean: THRESHOLDS are fixed per anomaliesId and restated in `method`, and only
// the most recent anomalies are included — anomalyCount stays the full total
// and omittedAnomalyCount says how many older ones were left out. Never
// persisted into report_json.
export const MAX_RESPONSE_ANOMALIES = 20;

export function metricAnomaliesForResponse({ analyses } = {}) {
  const result = detectMetricAnomalies({ analyses });
  if (!result) return null;
  const { thresholds: _thresholds, anomalies, ...projection } = result;
  const kept = anomalies.slice(-MAX_RESPONSE_ANOMALIES);
  return { ...projection, anomalies: kept, omittedAnomalyCount: anomalies.length - kept.length };
}

// Closed vocabularies of the projection, shared with consumers that must
// validate a projection they did not compute themselves (e.g. the export
// route, which renders a caller-supplied bundle).
export const ANOMALY_TYPES = Object.freeze(CHECKS.map((c) => c.type));
export const CHECK_STATUSES = Object.freeze(['evaluated', 'insufficient_data', 'unavailable', 'unknown_source_time', 'conflicting_observations']);
const MAX_VALIDATED_ENTRIES = 1000;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function anomalyEntryProblem(entry, at) {
  if (!isPlainObject(entry)) return `${at} must be an object`;
  if (!ANOMALY_TYPES.includes(entry.type)) return `${at}.type is not a known anomaly type`;
  if (typeof entry.metricKey !== 'string') return `${at}.metricKey must be a string`;
  if (entry.direction !== 'up' && entry.direction !== 'down') return `${at}.direction must be "up" or "down"`;
  if (entry.latest !== undefined && typeof entry.latest !== 'boolean') return `${at}.latest must be a boolean`;
  if (entry.favorable !== undefined && entry.favorable !== null && typeof entry.favorable !== 'boolean') return `${at}.favorable must be a boolean or null`;
  if (entry.unit !== undefined && entry.unit !== null && typeof entry.unit !== 'string') return `${at}.unit must be a string or null`;
  for (const side of ['previous', 'current']) {
    const point = entry[side];
    if (!isPlainObject(point)) return `${at}.${side} must be an object`;
    if (!isFiniteNumber(point.value)) return `${at}.${side}.value must be a finite number`;
    if (typeof point.observedAt !== 'string' || point.observedAt === '') return `${at}.${side}.observedAt must be a non-empty string`;
  }
  if (entry.change !== undefined) {
    if (!isPlainObject(entry.change)) return `${at}.change must be an object`;
    for (const key of ['abs', 'pct', 'ratio', 'perDay', 'baselinePerDay']) {
      const v = entry.change[key];
      if (v !== undefined && v !== null && !isFiniteNumber(v)) return `${at}.change.${key} must be a finite number or null`;
    }
  }
  return null;
}

function checkEntryProblem(entry, at) {
  if (!isPlainObject(entry)) return `${at} must be an object`;
  if (!ANOMALY_TYPES.includes(entry.type)) return `${at}.type is not a known anomaly type`;
  if (!CHECK_STATUSES.includes(entry.status)) return `${at}.status is not a known check status`;
  for (const key of ['observations', 'requiredObservations']) {
    if (!isCount(entry[key])) return `${at}.${key} must be a non-negative integer`;
  }
  if (entry.anomalyCount !== undefined && !isCount(entry.anomalyCount)) return `${at}.anomalyCount must be a non-negative integer`;
  return null;
}

// Structural check of a metric-anomalies projection (the shape
// metricAnomaliesForResponse returns). Returns null when valid, otherwise a
// short, safe description of the first problem. `null` and `undefined` are
// NOT valid projections here: callers decide what absence means.
export function validateMetricAnomalies(value) {
  if (!isPlainObject(value)) return 'metricAnomalies must be an object or null';
  if (value.anomaliesId !== undefined && typeof value.anomaliesId !== 'string') return 'metricAnomalies.anomaliesId must be a string';
  if (value.method !== undefined && typeof value.method !== 'string') return 'metricAnomalies.method must be a string';
  if (value.status !== undefined && value.status !== 'evaluated' && value.status !== 'insufficient_data') {
    return 'metricAnomalies.status is not a known status';
  }
  for (const key of ['analysisCount', 'anomalyCount', 'latestAnomalyCount', 'omittedAnomalyCount']) {
    if (value[key] !== undefined && !isCount(value[key])) return `metricAnomalies.${key} must be a non-negative integer`;
  }
  for (const [key, problem] of [['anomalies', anomalyEntryProblem], ['checks', checkEntryProblem]]) {
    const list = value[key];
    if (!Array.isArray(list)) return `metricAnomalies.${key} must be an array`;
    if (list.length > MAX_VALIDATED_ENTRIES) return `metricAnomalies.${key} has too many entries`;
    for (let i = 0; i < list.length; i += 1) {
      const found = problem(list[i], `metricAnomalies.${key}[${i}]`);
      if (found) return found;
    }
  }
  return null;
}
