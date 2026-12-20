// Deterministic (non-AI) Competitor Intelligence: compares N (>=2) products'
// already-computed Metrics, dimension by dimension. No giant arbitrary
// "competitor score" — each dimension is independently evaluated and stays
// honest about partial/missing evidence (a subject missing a metric marks
// the dimension PARTIAL, never silently excluded or treated as "loses").
//
// Shape per dimension: key/label -> observation (plain-language, factual) ->
// evidence (evidenceIds, unioned across subjects) -> comparison (per-subject
// values + gap) -> implication (a short, hedged, non-causal note — never a
// quality/fraud/pricing-strategy/causation claim, matching the voice already
// established in analysis/deterministic-analyzer.js).
//
// subjects: [{ id, label, metrics: Metric[] }, ...] — pure function, no I/O.
export const COMPARISON_ANALYZER_ID = 'comparison-v1';

function round2(value) {
  return Math.round(value * 100) / 100;
}

const IMPLICATIONS = {
  price_observation:
    'A price gap alone does not establish which listing is the better value — it does not account for quality, ' +
    'availability, shipping, or seller reputation differences.',
  rating_quality:
    'A higher rating tier is commonly associated with lower perceived risk to a buyer, but this is not a causal ' +
    'claim and does not account for price, availability, or review volume differences.',
  customer_satisfaction:
    'A higher satisfied-share signal may indicate a stronger customer experience on this dimension alone; it does ' +
    'not establish overall product superiority and ignores price/availability.',
  review_volume:
    'Review volume affects how much weight the other rating-based metrics can bear (see evidenceStrength on ' +
    'customer_satisfaction) — a higher count is not itself evidence of a better product.',
  discount_relation:
    'A larger discount is a pricing observation only — it makes no claim about product quality or deal ' +
    'legitimacy.',
  customer_theme_coverage:
    'Theme coverage reflects how much customer-review evidence each subject has, not which subject customers ' +
    'prefer — compare the sentiment split, not just the count.',
  category_rank:
    'A lower Best Sellers Rank indicates better relative standing in that specific category at the time of observation, ' +
    'but this is a relative snapshot only and makes no claim about absolute sales volume, revenue, conversion rate, or product superiority.',
};

const DIMENSIONS = [
  {
    key: 'price_observation',
    label: 'Price',
    metricKey: 'price_observation',
    polarity: 'lower_favorable',
    scalar: (m) => m.value.amount,
    unit: (m) => m.value.currency,
  },
  {
    key: 'rating_quality',
    label: 'Rating quality',
    metricKey: 'rating_quality',
    polarity: 'higher_favorable',
    scalar: (m) => m.value.rating,
    unit: () => 'stars',
  },
  {
    key: 'customer_satisfaction',
    label: 'Customer satisfaction (satisfied share)',
    metricKey: 'customer_satisfaction',
    polarity: 'higher_favorable',
    scalar: (m) => m.value.satisfiedShare,
    unit: () => 'ratio',
  },
  {
    key: 'review_volume',
    label: 'Review volume',
    metricKey: 'review_volume',
    polarity: 'neutral',
    scalar: (m) => m.value.count,
    unit: () => 'reviews',
  },
  {
    key: 'discount_relation',
    label: 'Discount vs list price',
    metricKey: 'discount_relation',
    polarity: 'higher_favorable',
    scalar: (m) => m.value.discountPct,
    unit: () => 'percent',
  },
  {
    key: 'customer_theme_coverage',
    label: 'Customer review theme coverage',
    metricKey: 'customer_theme_coverage',
    polarity: 'neutral',
    scalar: (m) => m.value.themeCount,
    unit: () => 'themes',
  },
  {
    key: 'category_rank',
    label: 'Best Sellers Rank',
    metricKey: 'category_rank',
    polarity: 'lower_favorable',
    scalar: (m) => m.value.rank,
    unit: (m) => m.value.category ?? m.unit ?? null,
  },
];

function compareOneDimension(def, subjects) {
  const perSubject = subjects.map((s) => {
    const metric = s.metrics.find((m) => m.key === def.metricKey);
    const available = Boolean(metric && metric.state === 'AVAILABLE');
    return {
      subjectId: s.id,
      label: s.label ?? s.id,
      state: metric ? metric.state : 'UNAVAILABLE',
      value: available ? metric.value : null,
      scalarValue: available ? def.scalar(metric) : null,
      unit: available ? def.unit(metric) : null,
      evidenceIds: metric?.evidenceIds ?? [],
    };
  });

  const availableCount = perSubject.filter((p) => p.state === 'AVAILABLE').length;
  const state = availableCount === 0 ? 'UNAVAILABLE' : availableCount < subjects.length ? 'PARTIAL' : 'AVAILABLE';
  const evidenceIds = Array.from(new Set(perSubject.flatMap((p) => p.evidenceIds)));

  let observation = null;
  let leaderSubjectId = null;
  let gap = null;
  let comparability = null;

  if (state === 'UNAVAILABLE') {
    observation = `${def.label}: no subject has this metric available.`;
  } else {
    const withScalar = perSubject.filter((p) => typeof p.scalarValue === 'number');
    const missingUnit = withScalar.some((p) => !p.unit);
    const units = new Set(withScalar.map((p) => p.unit).filter(Boolean));
    const comparable = !missingUnit && units.size <= 1 && withScalar.length >= 2;

    // Human-facing text always names subjects by their real product label —
    // subjectId (an internal database primary key) is retained on `values`
    // for programmatic/UI matching, never for prose. Found via a real
    // rendered-browser usability pass: every dimension's observation was
    // showing raw UUIDs (e.g. "f0ae7701-b667-...=34.9 USD"), which is exactly
    // the class of defect already fixed once in decision-analyzer.js's
    // context string — this is the actual root instance of it.
    const valueList = perSubject
      .map((p) => (p.state === 'AVAILABLE' ? `${p.label}=${p.scalarValue}${p.unit ? ` ${p.unit}` : ''}` : `${p.label}=unavailable`))
      .join('; ');

    if (comparable) {
      const sorted = [...withScalar].sort((a, b) =>
        def.polarity === 'lower_favorable' ? a.scalarValue - b.scalarValue : b.scalarValue - a.scalarValue
      );
      gap = round2(Math.abs(sorted[0].scalarValue - sorted[sorted.length - 1].scalarValue));
      if (def.polarity !== 'neutral' && gap > 0) leaderSubjectId = sorted[0].subjectId;
      observation = `${def.label}: ${valueList}${state === 'PARTIAL' ? ' (partial — not every subject has this evidence)' : ''}.`;
      
      const bestValue = sorted[0].scalarValue;
      for (const p of perSubject) {
        if (p.state !== 'AVAILABLE' || def.polarity === 'neutral') {
          p.deltaClassification = 'INCOMPARABLE';
        } else if (p.scalarValue === bestValue) {
          p.deltaClassification = gap === 0 ? 'PARITY' : 'ADVANTAGE';
        } else {
          p.deltaClassification = 'DISADVANTAGE';
        }
      }
    } else {
      if (missingUnit) {
        observation = `${def.label}: ${valueList} — unit not recorded for at least one subject, not directly comparable.`;
      } else if (units.size > 1) {
        observation = `${def.label}: values present but not directly comparable across subjects (mismatched units: ${[...units].join(', ')}).`;
      } else {
        observation = `${def.label}: ${valueList}${state === 'PARTIAL' ? ' (only one subject has this evidence — no comparison possible yet)' : ''}.`;
      }
      for (const p of perSubject) {
        p.deltaClassification = 'INCOMPARABLE';
      }
    }

    comparability = comparable ? 'COMPARABLE' : missingUnit ? 'MISSING_UNITS' : units.size > 1 ? 'MISMATCHED_UNITS' : 'INSUFFICIENT';
  }

  return {
    key: def.key,
    label: def.label,
    state,
    values: perSubject,
    observation,
    leaderSubjectId,
    gap,
    comparability,
    evidenceIds,
    implication: state === 'UNAVAILABLE' ? null : IMPLICATIONS[def.key],
    method: `${COMPARISON_ANALYZER_ID}:${def.key}`,
  };
}

export function compareListings({ subjects }) {
  if (!Array.isArray(subjects) || subjects.length < 2) {
    throw new Error('compareListings requires at least 2 subjects');
  }
  for (const s of subjects) {
    if (!s || typeof s.id !== 'string' || s.id === '' || !Array.isArray(s.metrics)) {
      throw new Error('compareListings: every subject requires an id and a metrics array');
    }
  }
  return { dimensions: DIMENSIONS.map((def) => compareOneDimension(def, subjects)) };
}
