// Deterministic change analysis: compare two persisted analyses of the SAME
// listing and report what materially changed. Pure — no I/O, no clock beyond
// the timestamps already on the analyses, no AI. Mirrors the "unavailable, not
// guessed" rule of deterministic-analyzer.js: a numeric change is only emitted
// when the metric was AVAILABLE with a comparable scalar in BOTH analyses.
//
// "Favorable" is judged from a product-evaluation (buyer/market intelligence)
// lens and is intentionally explicit here rather than inferred.

import { createMetricChange } from '../domain/metric-change.js';

export const HISTORY_ANALYZER_ID = 'history-v1';

// key -> extract a comparable scalar (+ optional unit) from an AVAILABLE metric.
const COMPARATORS = {
  rating_quality: (m) => ({ scalar: numeric(m.value?.rating), unit: 'stars' }),
  review_volume: (m) => ({ scalar: numeric(m.value?.count), unit: 'reviews' }),
  price_observation: (m) => ({ scalar: numeric(m.value?.amount), unit: m.value?.currency ?? null }),
  discount_relation: (m) => ({ scalar: numeric(m.value?.discountPct), unit: 'percent' }),
  data_completeness: (m) => ({ scalar: numeric(m.value?.ratio), unit: 'ratio' }),
  evidence_confidence: (m) => ({ scalar: numeric(m.value?.averageConfidence), unit: 'score' }),
  customer_satisfaction: (m) => ({ scalar: numeric(m.value?.satisfiedShare), unit: 'ratio' }),
  category_rank: (m) => ({ scalar: numeric(m.value?.rank), unit: m.value?.category ?? m.unit ?? null }),
};

// key -> which direction is better for someone evaluating the product.
const FAVORABLE_DIRECTION = {
  rating_quality: 'up',
  review_volume: 'up',
  price_observation: 'down',
  discount_relation: 'up',
  data_completeness: 'up',
  evidence_confidence: 'up',
  customer_satisfaction: 'up',
  category_rank: 'down',
};

// key -> minimum change to be considered "material" (noise gate).
const MATERIAL_THRESHOLD = {
  rating_quality: { absDelta: 0.1 },
  review_volume: { pct: 10 },
  price_observation: { pct: 2 },
  discount_relation: { absDelta: 1 },
  data_completeness: { absDelta: 0.05 },
  evidence_confidence: { absDelta: 0.05 },
  customer_satisfaction: { absDelta: 0.05 },
  category_rank: { absDelta: 1 },
};

function numeric(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function indexByKey(metrics) {
  const map = new Map();
  for (const m of metrics ?? []) {
    if (m && typeof m.key === 'string' && !map.has(m.key)) map.set(m.key, m);
  }
  return map;
}

function isMaterial(key, absDelta, pctChange) {
  const t = MATERIAL_THRESHOLD[key];
  if (!t) return true;
  if (t.absDelta !== undefined && absDelta >= t.absDelta) return true;
  if (t.pct !== undefined && pctChange !== null && Math.abs(pctChange) >= t.pct) return true;
  return false;
}

function compareOneMetric(key, prevMetric, currMetric) {
  const label = currMetric?.label ?? prevMetric?.label ?? key;
  const prevAvail = prevMetric?.state === 'AVAILABLE';
  const currAvail = currMetric?.state === 'AVAILABLE';
  const cmp = COMPARATORS[key];
  const prev = prevAvail && cmp ? cmp(prevMetric) : { scalar: null, unit: prevMetric?.unit ?? null };
  const curr = currAvail && cmp ? cmp(currMetric) : { scalar: null, unit: currMetric?.unit ?? null };
  const observations = {
    previousValue: prev.scalar, currentValue: curr.scalar,
    previousAt: prevMetric?.computedAt ?? null, currentAt: currMetric?.computedAt ?? null,
    previousUnit: prev.unit, currentUnit: curr.unit,
    previousEvidenceIds: prevMetric?.evidenceIds ?? [], currentEvidenceIds: currMetric?.evidenceIds ?? [],
  };

  if (prevAvail && !currAvail) {
    return createMetricChange({
      ...observations,
      key, label, transition: 'became_unavailable',
      reason: currMetric?.reason ?? 'metric no longer available',
      material: true,
    });
  }
  if (!prevAvail && currAvail) {
    return createMetricChange({
      ...observations,
      key, label, transition: 'became_available',
      reason: 'metric available in the current analysis but not the baseline',
      material: true,
    });
  }
  if (!prevAvail && !currAvail) return null;

  if (!cmp) return null; // AVAILABLE in both but no scalar comparator for this key

  if (prev.scalar === null || curr.scalar === null) return null;

  // Price (and anything currency-bearing) is only comparable within one recorded,
  // matching currency — a missing currency on either side (even if both are
  // missing) means "same currency" was never actually established.
  if (key === 'price_observation' && (!prev.unit || !curr.unit || prev.unit !== curr.unit)) {
    const reason =
      !prev.unit || !curr.unit
        ? 'currency not recorded for at least one observation; numeric price change not computed'
        : `currency changed (${prev.unit} -> ${curr.unit}); numeric price change not computed`;
    return createMetricChange({
      ...observations,
      key, label, unit: curr.unit ?? prev.unit ?? null,
      transition: 'incomparable',
      reason,
      material: true,
    });
  }

  // Category rank is only comparable within one recorded, matching category —
  // a category change or missing category on either side means "same category"
  // was never established.
  if (key === 'category_rank' && (!prev.unit || !curr.unit || prev.unit !== curr.unit)) {
    const reason =
      !prev.unit || !curr.unit
        ? 'category not recorded for at least one observation; rank change not computed'
        : `category changed ("${prev.unit}" -> "${curr.unit}"); rank change not computed across different categories`;
    return createMetricChange({
      ...observations,
      key, label, unit: curr.unit ?? prev.unit ?? null,
      transition: 'incomparable',
      reason,
      material: true,
    });
  }

  const delta = round(curr.scalar - prev.scalar, 4);
  const pctChange = prev.scalar !== 0 ? round(((curr.scalar - prev.scalar) / Math.abs(prev.scalar)) * 100, 2) : null;
  const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const preferred = FAVORABLE_DIRECTION[key] ?? null;
  const favorable = direction === 'flat' || !preferred ? null : direction === preferred;
  const material = direction !== 'flat' && isMaterial(key, Math.abs(delta), pctChange);

  return createMetricChange({
    ...observations,
    key, label, unit: curr.unit ?? prev.unit ?? null,
    delta, pctChange, direction, favorable, material,
  });
}

function round(n, dp) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

function changeToFinding(change) {
  if (change.transition === 'became_unavailable') {
    return { changeType: 'metric_lost', metricKey: change.key, severity: 'MEDIUM',
      claim: `"${change.label}" was available last time but is now unavailable (${change.reason}).` };
  }
  if (change.transition === 'became_available') {
    return { changeType: 'metric_gained', metricKey: change.key, severity: 'LOW',
      claim: `"${change.label}" is now available (was not in the baseline analysis).` };
  }
  if (change.transition === 'incomparable') {
    return { changeType: 'metric_incomparable', metricKey: change.key, severity: 'MEDIUM',
      claim: `"${change.label}" changed in a way that is not numerically comparable: ${change.reason}.` };
  }
  const dirWord = change.direction === 'up' ? 'rose' : 'fell';
  const favWord = change.favorable === true ? 'favorable' : change.favorable === false ? 'unfavorable' : 'neutral';
  const pct = change.pctChange !== null ? ` (${change.pctChange > 0 ? '+' : ''}${change.pctChange}%)` : '';
  return {
    changeType: change.favorable === false ? 'regression' : 'movement',
    metricKey: change.key,
    severity: change.favorable === false ? 'HIGH' : 'LOW',
    claim: `"${change.label}" ${dirWord} from ${change.previous.value} to ${change.current.value} ${change.unit ?? ''}`.trim()
      + `${pct} between ${change.previous.at ?? 'baseline'} and ${change.current.at ?? 'now'} — ${favWord}.`,
  };
}

/**
 * @param {{analysisId:string, generatedAt:string, metrics:object[]}} current
 * @param {{analysisId:string, generatedAt:string, metrics:object[]}|null} previous
 */
export function compareAnalyses({ current, previous }) {
  if (!current || !Array.isArray(current.metrics)) {
    throw new Error('compareAnalyses requires a current analysis with a metrics array');
  }

  const base = {
    analyzer: HISTORY_ANALYZER_ID,
    baseline: null,
    current: { analysisId: current.analysisId ?? null, generatedAt: current.generatedAt ?? null },
    changes: [],
    findings: [],
    warnings: [],
    summary: {
      comparedMetricCount: 0,
      materialChangeCount: 0,
      favorableCount: 0,
      unfavorableCount: 0,
      note: 'no prior analysis for this listing — nothing to compare yet',
    },
  };

  if (!previous || !Array.isArray(previous.metrics)) {
    return base;
  }

  const prevByKey = indexByKey(previous.metrics);
  const currByKey = indexByKey(current.metrics);
  const keys = [...new Set([...prevByKey.keys(), ...currByKey.keys()])].sort();

  const changes = [];
  for (const key of keys) {
    const change = compareOneMetric(key, prevByKey.get(key), currByKey.get(key));
    if (change) changes.push(change);
  }

  const material = changes.filter((c) => c.material);
  const findings = material.map(changeToFinding);
  const warnings = material
    .filter((c) => c.transition === 'became_unavailable' || c.favorable === false)
    .map((c) => changeToFinding(c).claim);

  return {
    analyzer: HISTORY_ANALYZER_ID,
    baseline: { analysisId: previous.analysisId ?? null, generatedAt: previous.generatedAt ?? null },
    current: { analysisId: current.analysisId ?? null, generatedAt: current.generatedAt ?? null },
    changes,
    findings,
    warnings,
    summary: {
      comparedMetricCount: keys.length,
      materialChangeCount: material.length,
      favorableCount: material.filter((c) => c.favorable === true).length,
      unfavorableCount: material.filter((c) => c.favorable === false).length,
      note:
        material.length === 0
          ? 'no material change since the previous analysis'
          : `${material.length} material change(s) since the previous analysis`,
    },
  };
}
