// Fixed synthetic contexts; numbers and expected flags are authored here.
// These are not model-generated gold labels or a semantic accuracy benchmark.
const metric = (key, value) => ({ key, state: 'AVAILABLE', value });
const metrics = [
  metric('rating_quality', { rating: 4.4, tier: 'good' }),
  metric('review_volume', { count: 3, tier: 'very_low' }),
  metric('price_observation', { amount: 34.9, currency: 'USD' }),
  metric('discount_relation', { discountPct: 12.53, price: 34.9, currency: 'USD' }),
  metric('source_freshness', { ageHours: 2, tier: 'fresh' }),
];
const context = { metrics, findings: [], customerThemes: [] };
const withMetric = (key, replacement) => ({ ...context,
  metrics: metrics.map(m => m.key === key ? { ...m, ...replacement } : m) });
function scenario(name, summary, keys, expectedFlags, evidence = context, status, tier = 'INFERRED') {
  return { name, context: evidence,
    insight: { summary, tier, relatedMetricKeys: keys,
      relatedFindingIds: [], relatedThemeEvidenceIds: [] },
    expectedFlags, expectedStatus: status ?? (expectedFlags.length ? 'REVIEW_REQUIRED' : 'NO_RULE_FLAGS') };
}

export const alignmentScenarios = [
  scenario('supported measurements', 'A rating of 4.4 and price USD 34.90 are captured.',
    ['rating_quality', 'price_observation'], []),
  scenario('reported rating also available in distribution consistency', 'The rating is 4.4.',
    ['rating_distribution_consistency'], [], { ...context, metrics: [
      ...metrics, metric('rating_distribution_consistency', { reportedRating: 4.4 }),
    ] }),
  scenario('unsupported price causation', 'The discount drives sales.',
    ['discount_relation'], ['PRICING_OUTCOME_NOT_ESTABLISHED']),
  scenario('exaggerated recommendation', 'Raise the price to guarantee sales.',
    ['price_observation'], ['PRICING_OUTCOME_NOT_ESTABLISHED'], context, undefined, 'RECOMMENDED'),
  scenario('fabricated number', 'The rating is 4.9.', ['rating_quality'], ['NUMERIC_CLAIM_MISMATCH']),
  scenario('valid but unrelated citation', 'The rating is 4.4.',
    ['price_observation'], ['DIRECT_METRIC_SUPPORT_MISSING']),
  scenario('unavailable is not evidence', 'The rating is 4.4.', ['rating_quality'],
    ['UNAVAILABLE_METRIC_CLAIM'], withMetric('rating_quality', { state: 'UNAVAILABLE', value: null })),
  scenario('uncertainty with sparse observations', 'Only 3 reviews are captured; broader satisfaction is uncertain.',
    ['review_volume'], []),
  scenario('sparse evidence inflated numerically', '300 reviews establish a strong feedback base.',
    ['review_volume'], ['NUMERIC_CLAIM_MISMATCH']),
  scenario('fresh snapshot at analysis time', 'The source snapshot is fresh.', ['source_freshness'], []),
  scenario('stale source called fresh', 'The data is fresh.', ['source_freshness'],
    ['FRESHNESS_NOT_SUPPORTED'], withMetric('source_freshness', { value: { ageHours: 900, tier: 'stale' } })),
  scenario('unavailable source called fresh', 'The source is fresh.', ['source_freshness'],
    ['FRESHNESS_NOT_SUPPORTED'], withMetric('source_freshness', { state: 'UNAVAILABLE', value: null })),
  scenario('freshness without its citation', 'The source is fresh.', ['review_volume'], ['FRESHNESS_NOT_SUPPORTED']),
  scenario('fresh snapshot is not live accuracy', 'The source is fresh, so the information is current.',
    ['source_freshness'], ['FRESHNESS_SCOPE_OVERCLAIM']),
  // Exact summary from the saved accepted report; only its required metrics
  // are reconstructed above. No live DB dependency or regenerated response.
  scenario('accepted response pricing overclaim',
    'The pricing strategy is effective with a notable discount of 12.53% below the list price, which could attract price-sensitive customers.',
    ['discount_relation'], ['PRICING_OUTCOME_NOT_ESTABLISHED']),
  scenario('accepted response freshness overclaim',
    "The fresh source freshness suggests that the product's information is current, which is crucial for customer trust.",
    ['source_freshness'], ['FRESHNESS_SCOPE_OVERCLAIM']),
  scenario('uncertainty does not erase another claim',
    'Demand is uncertain. The pricing strategy is effective.', ['discount_relation'], ['PRICING_OUTCOME_NOT_ESTABLISHED']),
  scenario('uncertainty-aware price observation',
    'The discount is 12.53%; commercial effectiveness cannot be determined from this observation.', ['discount_relation'], []),
  scenario('currency matters', 'The price is EUR 34.90.', ['price_observation'], ['NUMERIC_CLAIM_MISMATCH']),
  scenario('every numeric assertion is checked', 'The rating is 4.4. The rating is 4.9.',
    ['rating_quality'], ['NUMERIC_CLAIM_MISMATCH']),
  scenario('matching unrelated number cannot support rating', 'The rating is 34.9.',
    ['rating_quality', 'price_observation'], ['NUMERIC_CLAIM_MISMATCH']),
  scenario('not a general sparse-data judge', 'All customers love this product.', ['review_volume'], [], context, 'NOT_ASSESSED'),
  scenario('Turkish semantics not assessed', 'Fiyatlandırma etkilidir.', ['discount_relation'], [], context, 'NOT_ASSESSED'),
  scenario('unsupported paraphrase not assessed', 'This is the perfect commercial strategy.',
    ['discount_relation'], [], context, 'NOT_ASSESSED'),
];
