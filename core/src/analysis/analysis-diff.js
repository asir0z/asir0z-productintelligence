// Deterministic change detection between two consecutive deterministic
// analyses of the SAME listing. Pure comparison over the Metric values each
// analysis already computed — no evidence re-reading, no AI, no new
// thresholds. "Historical deltas" is an explicit deterministic-first
// responsibility (docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md §15).
//
// A change is only emitted when both analyses actually carry the metric and
// a value / flag / state genuinely differs. A first-ever analysis (no
// previous) yields nothing; an unchanged metric yields nothing — the diff is
// never padded with "no change" noise.

export const ANALYSIS_DIFF_ID = 'analysis-diff-v1';

// source_freshness is time-relative by construction (snapshot age measured
// "now") — it moves on every capture and says nothing about the listing, so
// it is never diffed.
const IGNORED_KEYS = new Set(['source_freshness']);

// Metrics whose AVAILABLE value carries one scalar worth tracking over time.
// showPct: report a percent change (meaningful for price/rating/volume);
// for values that are already ratios/percentages the signed absolute delta
// is the clearer signal.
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
  category_rank: { field: 'rank', unitFrom: 'category', showPct: true },
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function indexByKey(metrics) {
  const map = new Map();
  for (const m of Array.isArray(metrics) ? metrics : []) {
    if (m && typeof m.key === 'string' && !map.has(m.key)) map.set(m.key, m);
  }
  return map;
}

function label(metric) {
  return metric.label ?? metric.key;
}

function stateChange(prev, curr) {
  if (prev.state === curr.state) return null;
  if (curr.state === 'UNAVAILABLE') {
    return {
      key: curr.key,
      label: label(curr),
      changeType: 'became_unavailable',
      from: prev.state,
      to: curr.state,
      ...(curr.reason ? { note: curr.reason } : {}),
      summary: `${label(curr)}: no longer available${curr.reason ? ` (${curr.reason})` : ''}`,
    };
  }
  return {
    key: curr.key,
    label: label(curr),
    changeType: 'became_available',
    from: prev.state,
    to: curr.state,
    summary: `${label(curr)}: now available`,
  };
}

function numericChange(prev, curr) {
  const track = NUMERIC_TRACKS[curr.key];
  const from = prev.value?.[track.field];
  const to = curr.value?.[track.field];
  const fromCurrency = prev.value?.currency ?? null;
  const toCurrency = curr.value?.currency ?? null;
  const currencySwapped =
    (curr.key === 'price_observation' || curr.key === 'discount_relation') &&
    fromCurrency !== toCurrency;

  if (typeof from !== 'number' || typeof to !== 'number') return null;

  // Currency-bearing scalars (price_observation, price_list_price_coherence)
  // are only numerically comparable within one recorded, matching currency —
  // a missing currency on either side (even both missing) means "same
  // currency" was never established. history-analyzer.js's compareOneMetric
  // already enforces exactly this rule for the consecutive-pair comparison
  // surface (4db7ca4/a1e2e6f); this diff-since-last surface shares the same
  // NUMERIC_TRACKS unitFrom shape but had drifted from it — a mismatched or
  // missing currency here still produced a fabricated absChange/pctChange
  // from the raw amounts, with only an informational note, not a block.
  if (track.unitFrom) {
    const fromUnit = prev.value?.[track.unitFrom] || null;
    const toUnit = curr.value?.[track.unitFrom] || null;
    if (!fromUnit || !toUnit || fromUnit !== toUnit) {
      const changeNoun =
        curr.key === 'price_observation'
          ? 'numeric price change'
          : curr.key === 'category_rank'
            ? 'rank change'
            : 'numeric change';
      const unitNoun = curr.key === 'category_rank' ? 'category' : 'currency';
      const reason =
        !fromUnit || !toUnit
          ? `${unitNoun} not recorded for at least one observation; ${changeNoun} not computed`
          : `${unitNoun} changed (${fromUnit} -> ${toUnit}); ${changeNoun} not computed`;
      return {
        key: curr.key,
        label: label(curr),
        changeType: 'incomparable',
        field: track.field,
        from,
        to,
        fromUnit,
        toUnit,
        note: reason,
        summary: `${label(curr)}: ${reason}`,
      };
    }
  }

  if (from === to) {
    // An identical amount in a different currency is still a real change.
    if (!currencySwapped) return null;
    return {
      key: curr.key,
      label: label(curr),
      changeType: 'value_changed',
      field: track.field,
      from,
      to,
      absChange: 0,
      pctChange: null,
      direction: 'flat',
      note: `currency ${fromCurrency ?? 'unknown'} → ${toCurrency ?? 'unknown'}`,
      summary: `${label(curr)}: currency ${fromCurrency ?? 'unknown'} → ${toCurrency ?? 'unknown'}`,
    };
  }

  const absChange = round2(to - from);
  const pctChange = from === 0 ? null : round2(((to - from) / Math.abs(from)) * 100);
  const direction = to > from ? 'up' : 'down';
  const unit =
    track.unitFrom && curr.value?.[track.unitFrom] ? curr.value[track.unitFrom] : track.unit ?? null;

  const notes = [];
  if (currencySwapped && fromCurrency && toCurrency) {
    notes.push(`currency ${fromCurrency} → ${toCurrency}`);
  }
  if (
    (curr.key === 'rating_quality' || curr.key === 'review_volume') &&
    prev.value?.tier !== curr.value?.tier
  ) {
    notes.push(`tier ${prev.value?.tier} → ${curr.value?.tier}`);
  }
  if (curr.key === 'rating_polarization' && prev.value?.shape !== curr.value?.shape) {
    notes.push(`shape ${prev.value?.shape} → ${curr.value?.shape}`);
  }
  if (curr.key === 'customer_satisfaction' && prev.value?.tier !== curr.value?.tier) {
    notes.push(`tier ${prev.value?.tier} → ${curr.value?.tier}`);
  }
  if (curr.key === 'rating_distribution_consistency' && prev.value?.classification !== curr.value?.classification) {
    notes.push(`classification ${prev.value?.classification} → ${curr.value?.classification}`);
  }
  if (curr.key === 'distribution_count_coverage' && prev.value?.classification !== curr.value?.classification) {
    notes.push(`classification ${prev.value?.classification} → ${curr.value?.classification}`);
  }
  if (curr.key === 'price_list_price_coherence' && prev.value?.classification !== curr.value?.classification) {
    notes.push(`classification ${prev.value?.classification} → ${curr.value?.classification}`);
  }

  const unitStr = unit ? ` ${unit}` : '';
  const changeStr =
    track.showPct && pctChange !== null
      ? `${direction} ${Math.abs(pctChange)}%`
      : `${absChange > 0 ? '+' : ''}${absChange}`;

  return {
    key: curr.key,
    label: label(curr),
    changeType: 'value_changed',
    field: track.field,
    from,
    to,
    absChange,
    pctChange,
    direction,
    ...(unit ? { unit } : {}),
    ...(notes.length ? { note: notes.join('; ') } : {}),
    summary: `${label(curr)}: ${from} → ${to}${unitStr} (${changeStr})`,
  };
}

function flagChange(prev, curr) {
  const from = prev.value?.consistent;
  const to = curr.value?.consistent;
  if (typeof from !== 'boolean' || typeof to !== 'boolean' || from === to) return null;
  const reason = curr.value?.reason ?? null;
  const word = (v) => (v ? 'consistent' : 'inconsistent');
  return {
    key: curr.key,
    label: label(curr),
    changeType: 'flag_flipped',
    field: 'consistent',
    from,
    to,
    ...(reason ? { note: reason } : {}),
    summary: `${label(curr)}: ${word(from)} → ${word(to)}${reason ? ` (${reason})` : ''}`,
  };
}

function stringChange(prev, curr) {
  const from = prev.value?.sellerName;
  const to = curr.value?.sellerName;
  if (typeof from !== 'string' || typeof to !== 'string' || from === to) return null;
  return {
    key: curr.key,
    label: label(curr),
    changeType: 'string_changed',
    field: 'sellerName',
    from,
    to,
    summary: `${label(curr)}: "${from}" → "${to}"`,
  };
}

// previous / current: objects shaped like { metrics: Metric[] } — the
// deterministic analyzer's output, or a persisted analysis row's parsed
// metrics_json. Returns an ordered list of change objects (order follows
// current.metrics), each with a machine-readable shape and a `summary`
// string for direct display.
export function diffAnalyses({ previous, current } = {}) {
  const currentMetrics = current?.metrics;
  if (!Array.isArray(currentMetrics)) {
    throw new Error('diffAnalyses requires current.metrics to be an array');
  }

  const previousByKey = indexByKey(previous?.metrics);
  if (previousByKey.size === 0) return [];

  const changes = [];
  for (const curr of currentMetrics) {
    if (!curr || typeof curr.key !== 'string' || IGNORED_KEYS.has(curr.key)) continue;
    const prev = previousByKey.get(curr.key);
    if (!prev) continue;

    const transition = stateChange(prev, curr);
    if (transition) {
      // A state flip supersedes any value delta for the same metric.
      changes.push(transition);
      continue;
    }
    if (prev.state !== 'AVAILABLE' || curr.state !== 'AVAILABLE') continue;

    let change = null;
    if (NUMERIC_TRACKS[curr.key]) change = numericChange(prev, curr);
    else if (curr.key === 'rating_review_consistency') change = flagChange(prev, curr);
    else if (curr.key === 'seller_availability') change = stringChange(prev, curr);

    if (change) changes.push(change);
  }
  return changes;
}
