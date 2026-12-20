// Deterministic metric history across ALL of a listing's consecutive
// deterministic analyses — the whole-trajectory counterpart to
// analysis-diff.js (which only compares the latest two). Pure computation
// over the Metric values each analysis already persisted: no evidence
// re-reading, no AI, no new thresholds. "Historical deltas" and "ranking"
// are explicit deterministic-first responsibilities
// (docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md §12, §15).
//
// A point is only emitted from an analysis that actually carried the metric.
// Summary numbers (first/last/min/max, netChange, trend) are derived only
// from AVAILABLE points — an UNAVAILABLE analysis contributes a point to the
// timeline (so a gap is visible) but never a fabricated value. Fewer than
// two AVAILABLE points yields trend: 'insufficient_data', never a guess.

export const METRIC_HISTORY_ID = 'metric-history-v1';

// source_freshness is time-relative by construction (snapshot age measured
// "now") — it moves on every capture and says nothing about the listing
// over time, so it is never tracked. Same rule as analysis-diff.js.
const IGNORED_KEYS = new Set(['source_freshness']);

// The one scalar each AVAILABLE metric value carries that is worth a time
// series. Deliberately mirrors analysis-diff.js#NUMERIC_TRACKS — history and
// diff must agree on what "the number" for a metric is.
const NUMERIC_TRACKS = {
  price_observation: { field: 'amount', unitFrom: 'currency', showPct: true },
  rating_quality: { field: 'rating', showPct: true },
  review_volume: { field: 'count', unit: 'reviews', showPct: true },
  answered_question_count: { field: 'count', unit: 'questions', showPct: true },
  discount_relation: { field: 'discountPct', unit: 'percent', showPct: false },
  data_completeness: { field: 'ratio', showPct: false },
  evidence_confidence: { field: 'averageConfidence', showPct: false },
  rating_polarization: { field: 'score', unit: 'ratio', showPct: false },
  customer_satisfaction: { field: 'satisfiedShare', unit: 'ratio', showPct: false },
  rating_distribution_consistency: { field: 'minimumDeviation', unit: 'rating_points', showPct: false },
  distribution_count_coverage: { field: 'difference', unit: 'reviews', showPct: false },
  price_list_price_coherence: { field: 'difference', unitFrom: 'currency', showPct: false },
  customer_theme_coverage: { field: 'themeCount', unit: 'themes', showPct: false },
  // A rank only means something inside one category, so the BSR summary is
  // taken over the CURRENT contiguous same-category segment (see
  // segmentComparable below) rather than anchored on the first category.
  category_rank: { field: 'rank', unitFrom: 'category', showPct: true, segmentByUnit: true, positiveInteger: true },
};

// Identity of a segmented (BSR) point: the category plus, when the value
// carries them, a category id and marketplace — the same display name on a
// different marketplace or category node is a different ranking.
function segmentIdentity(value, track) {
  const unit = value?.[track.unitFrom] || null;
  if (!unit) return null;
  return JSON.stringify([unit, value.categoryId ?? null, value.marketplace ?? null]);
}

// Marks comparable only the valued points of the latest contiguous segment
// (UNAVAILABLE points neither break nor join it) and lists each identity
// change between consecutive valued points. Never chains a delta across a
// category change, and never reports a stale category's value as `last`.
function segmentComparable(points, identities) {
  const valued = points.map((p, i) => i).filter((i) => typeof points[i].value === 'number');
  const unitTransitions = [];
  for (let k = 1; k < valued.length; k += 1) {
    const prev = valued[k - 1];
    const curr = valued[k];
    if (identities[prev] !== identities[curr]) {
      unitTransitions.push({
        at: points[curr].generatedAt,
        analysisId: points[curr].analysisId,
        fromUnit: points[prev].unit ?? null,
        toUnit: points[curr].unit ?? null,
      });
    }
  }
  for (const i of valued) points[i].comparable = false;
  if (valued.length > 0) {
    const current = identities[valued[valued.length - 1]];
    for (let k = valued.length - 1; k >= 0 && current !== null && identities[valued[k]] === current; k -= 1) {
      points[valued[k]].comparable = true;
    }
  }
  return unitTransitions;
}

// Metrics whose AVAILABLE value carries one non-numeric scalar worth a
// change-only timeline (seller hijacking, a consistency flag flipping back
// and forth over many captures).
const CATEGORICAL_TRACKS = {
  seller_availability: { field: 'sellerName', kind: 'string', label: 'Seller availability' },
  rating_review_consistency: { field: 'consistent', kind: 'flag', label: 'Rating / review-count consistency' },
  rating_polarization: { field: 'shape', kind: 'string', label: 'Rating polarization shape' },
  customer_satisfaction: { field: 'tier', kind: 'string', label: 'Customer satisfaction tier' },
  rating_distribution_consistency: { field: 'classification', kind: 'string', label: 'Rating distribution consistency' },
  distribution_count_coverage: { field: 'classification', kind: 'string', label: 'Star-distribution review coverage' },
  price_list_price_coherence: { field: 'classification', kind: 'string', label: 'Price vs list-price coherence' },
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function label(metric, fallback) {
  return metric?.label ?? fallback;
}

// Normalizes a persisted analysis row ({ id, generated_at, metrics_json })
// or an already-parsed shape ({ analysisId|id, generatedAt|generated_at,
// metrics }) into { analysisId, generatedAt, metrics: Metric[] }.
function normalizeEntry(entry) {
  const analysisId = entry.analysisId ?? entry.id ?? null;
  const generatedAt = entry.generatedAt ?? entry.generated_at ?? null;
  let metrics = entry.metrics;
  if (!Array.isArray(metrics)) {
    try {
      metrics = JSON.parse(entry.metrics_json ?? '[]');
    } catch {
      metrics = [];
    }
  }
  return { analysisId, generatedAt, metrics: Array.isArray(metrics) ? metrics : [] };
}

// Stable chronological order (oldest → newest). Entries with an unparseable
// timestamp keep their given position relative to each other and sort last;
// equal timestamps preserve input order (so a caller passing rows already in
// a deterministic order — e.g. repository.js#getAnalysesByListing — gets a
// deterministic series).
function chronological(entries) {
  return entries
    .map((e, i) => ({ e, i, t: Date.parse(e.generatedAt ?? '') }))
    .sort((a, b) => {
      const at = Number.isNaN(a.t) ? Infinity : a.t;
      const bt = Number.isNaN(b.t) ? Infinity : b.t;
      return at - bt || a.i - b.i;
    })
    .map((x) => x.e);
}

function metricOf(entry, key) {
  return entry.metrics.find((m) => m && m.key === key) ?? null;
}

// Analysis time is not marketplace-observation time. A cache-only analysis
// may legitimately reuse a capture, so count the explicit source timestamps
// carried by source_freshness rather than presenting every analysis as a new
// observation. Unknown timestamps stay unknown; they are never deduplicated
// or treated as fresh evidence.
function sourceObservationSummary(orderedEntries) {
  const observedAt = orderedEntries.map((entry) => {
    const metric = metricOf(entry, 'source_freshness');
    const value = metric?.state === 'AVAILABLE' ? metric.value?.observedAt : null;
    return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
  });
  const known = observedAt.filter(Boolean).map((value) => Date.parse(value));
  const distinct = new Set(known);
  const unknownAnalysisCount = observedAt.length - known.length;
  const sharedSourceObservationTime = known.length > distinct.size;
  const chronologicallyIncreasing =
    unknownAnalysisCount === 0 && known.every((time, index) => index === 0 || time > known[index - 1]);
  const trendEligible = distinct.size >= 2 && chronologicallyIncreasing;
  return {
    knownAnalysisCount: known.length,
    distinctSourceObservationCount: distinct.size,
    unknownAnalysisCount,
    sharedSourceObservationTime,
    chronologicallyIncreasing,
    trendEligible,
    trendIneligibilityReason: trendEligible
      ? null
      : unknownAnalysisCount > 0
        ? 'unknown_source_time'
        : sharedSourceObservationTime
          ? 'shared_source_time'
          : !chronologicallyIncreasing
            ? 'non_increasing_source_time'
          : 'fewer_than_two_distinct_source_times',
  };
}

function numericSeries(orderedEntries, key) {
  const track = NUMERIC_TRACKS[key];
  const points = [];
  let labelText = key;
  let unit = track.unit ?? null;
  // For unit-bearing tracks (currently only price_observation and
  // price_list_price_coherence, both keyed off currency), the FIRST
  // available point that actually carries a unit establishes the series'
  // comparable unit. A later point missing that unit, or carrying a
  // different one, is a real observation (kept in `points` for visibility)
  // but is excluded from `available`/netChange/trend below — the same
  // "missing/mismatched currency can never yield a numeric comparison"
  // invariant compareListings/compareAnalyses already enforce (4db7ca4,
  // a1e2e6f), applied here across a whole trajectory instead of one pair.
  let establishedUnit = null;
  const identities = [];

  for (const entry of orderedEntries) {
    const metric = metricOf(entry, key);
    if (!metric) continue; // this analysis didn't carry the metric at all
    labelText = label(metric, key);
    const base = { analysisId: entry.analysisId, generatedAt: entry.generatedAt, state: metric.state };
    if (metric.state === 'AVAILABLE') {
      let value = metric.value?.[track.field];
      // A persisted rank of 0, a negative or a fraction is not a rank.
      if (track.positiveInteger && !(Number.isInteger(value) && value > 0)) value = null;
      let comparable = true;
      if (track.segmentByUnit) {
        // Provisional; segmentComparable() decides once the series is known.
        identities[points.length] = segmentIdentity(metric.value, track);
        if (typeof value === 'number') {
          points.push({ ...base, value, unit: metric.value?.[track.unitFrom] || null, comparable });
          continue;
        }
      } else if (track.unitFrom) {
        const pointUnit = metric.value?.[track.unitFrom] || null;
        if (establishedUnit === null && pointUnit) establishedUnit = pointUnit;
        comparable = Boolean(pointUnit) && pointUnit === establishedUnit;
        if (comparable) unit = pointUnit;
      }
      points.push(
        typeof value === 'number'
          ? { ...base, value, comparable }
          : { ...base, state: 'UNAVAILABLE', value: null, comparable: true }
      );
    } else {
      points.push({ ...base, value: null, comparable: true });
    }
  }

  if (points.length === 0) return null;

  let unitTransitions = null;
  if (track.segmentByUnit) {
    unitTransitions = segmentComparable(points, identities);
    const current = [...points].reverse().find((p) => typeof p.value === 'number' && p.comparable);
    unit = current?.unit ?? null;
  }
  const segmentFields = unitTransitions ? { unitTransitions } : {};

  const available = points.filter((p) => typeof p.value === 'number' && p.comparable);
  const values = available.map((p) => p.value);

  const availabilityTransitions = [];
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1].state;
    const to = points[i].state;
    if (from !== to) {
      availabilityTransitions.push({ at: points[i].generatedAt, analysisId: points[i].analysisId, from, to });
    }
  }

  if (available.length === 0) {
    return {
      key,
      label: labelText,
      unit,
      points,
      observations: 0,
      first: null,
      last: null,
      min: null,
      max: null,
      netChange: null,
      trend: 'insufficient_data',
      availabilityTransitions,
      ...segmentFields,
    };
  }

  const first = values[0];
  const last = values[values.length - 1];
  const min = Math.min(...values);
  const max = Math.max(...values);

  let netChange = null;
  let trend = 'insufficient_data';
  if (available.length >= 2) {
    const abs = round2(last - first);
    const pct = first === 0 ? null : round2(((last - first) / Math.abs(first)) * 100);
    netChange = {
      abs,
      pct: track.showPct ? pct : null,
      direction: abs > 0 ? 'up' : abs < 0 ? 'down' : 'flat',
    };

    const deltas = [];
    for (let i = 1; i < values.length; i += 1) deltas.push(round2(values[i] - values[i - 1]));
    const anyUp = deltas.some((d) => d > 0);
    const anyDown = deltas.some((d) => d < 0);
    if (!anyUp && !anyDown) trend = 'flat';
    else if (anyUp && !anyDown) trend = 'increasing';
    else if (anyDown && !anyUp) trend = 'decreasing';
    else trend = 'fluctuating';
  }

  return {
    key,
    label: labelText,
    unit,
    points,
    observations: available.length,
    first,
    last,
    min,
    max,
    netChange,
    trend,
    availabilityTransitions,
    ...segmentFields,
  };
}

function categoricalSeries(orderedEntries, key) {
  const track = CATEGORICAL_TRACKS[key];
  const timeline = [];
  let labelText = track.label;
  let distinct = new Set();
  let lastValue;
  let hadValue = false;

  for (const entry of orderedEntries) {
    const metric = metricOf(entry, key);
    if (!metric || metric.state !== 'AVAILABLE') continue;
    const raw = metric.value?.[track.field];
    const value = track.kind === 'flag' ? (typeof raw === 'boolean' ? raw : null) : typeof raw === 'string' && raw !== '' ? raw : null;
    if (value === null) continue;
    labelText = label(metric, track.label);
    distinct.add(value);
    if (!hadValue || value !== lastValue) {
      timeline.push({ analysisId: entry.analysisId, generatedAt: entry.generatedAt, value });
      lastValue = value;
      hadValue = true;
    }
  }

  if (!hadValue) return null;

  return {
    key,
    label: labelText,
    kind: track.kind,
    // change-only: an entry per point where the value differs from the prior
    // one (the first observed value is always included).
    timeline,
    distinctValues: distinct.size,
    changeCount: Math.max(0, timeline.length - 1),
    current: timeline[timeline.length - 1].value,
  };
}

// analyses: an array of this listing's deterministic analyses. Accepts
// persisted rows ({ id, generated_at, metrics_json }) or parsed shapes
// ({ analysisId|id, generatedAt|generated_at, metrics }). Entries are sorted
// by generated_at ascending; when two share a millisecond the given input
// order is the tiebreak, so pass them oldest-first (e.g.
// repository.js#getAnalysesByListing(...).slice().reverse()) for a fully
// deterministic series. Returns null when there are fewer than two analyses
// — a single analysis is not a history, and analysis-diff.js already covers
// "vs the one previous".
export function buildMetricHistory({ analyses } = {}) {
  if (!Array.isArray(analyses)) {
    throw new Error('buildMetricHistory requires an analyses array');
  }
  const entries = analyses.map(normalizeEntry);
  if (entries.length < 2) return null;

  const ordered = chronological(entries);
  const timestamps = ordered.map((e) => Date.parse(e.generatedAt ?? '')).filter((t) => !Number.isNaN(t));
  const firstAnalysisAt = ordered[0].generatedAt ?? null;
  const lastAnalysisAt = ordered[ordered.length - 1].generatedAt ?? null;
  const spanHours =
    timestamps.length >= 2 ? round2((Math.max(...timestamps) - Math.min(...timestamps)) / (1000 * 60 * 60)) : null;

  const numericMetrics = [];
  for (const key of Object.keys(NUMERIC_TRACKS)) {
    if (IGNORED_KEYS.has(key)) continue;
    const series = numericSeries(ordered, key);
    if (series) numericMetrics.push(series);
  }

  const categoricalMetrics = [];
  for (const key of Object.keys(CATEGORICAL_TRACKS)) {
    const series = categoricalSeries(ordered, key);
    if (series) categoricalMetrics.push(series);
  }

  return {
    historyId: METRIC_HISTORY_ID,
    analysisCount: ordered.length,
    sourceObservations: sourceObservationSummary(ordered),
    firstAnalysisAt,
    lastAnalysisAt,
    spanHours,
    trackedMetricKeys: numericMetrics.map((m) => m.key),
    metrics: numericMetrics,
    categorical: categoricalMetrics,
  };
}
