// Offline review aid, deliberately NOT a runtime filter or semantic judge.
// Checks a small English claim vocabulary against direct metric citations.
// NO_RULE_FLAGS means only that these rules found nothing; it is not approval.
export function evaluateInsightAlignment(insight, context) {
  const summary = insight.summary ?? '';
  const metrics = context.metrics ?? [];
  const citedKeys = new Set(insight.relatedMetricKeys ?? []);
  const flags = [];
  const checkedClaims = [];
  function flag(code, claim, detail) {
    flags.push({ code, claim, detail });
  }

  // Typed comparisons avoid accepting a rating merely because the same
  // number occurs in a price, quote count, unrelated metric, or metadata.
  // Findings/themes are not expanded into numeric support by this evaluator.
  const number = '(\\d+(?:,\\d{3})*(?:\\.\\d+)?)';
  const numericRules = [
    { pattern: new RegExp(`\\brating (?:is |of )?${number}\\b`, 'gi'),
      fields: [['rating_quality', 'rating'], ['customer_satisfaction', 'reportedRating'],
        ['rating_distribution_consistency', 'reportedRating']] },
    { pattern: new RegExp(`\\b${number} reviews\\b`, 'gi'),
      fields: [['review_volume', 'count'], ['customer_satisfaction', 'reviewCount']] },
    { pattern: new RegExp(`\\bdiscount (?:of |is )?${number}\\s*%`, 'gi'),
      fields: [['discount_relation', 'discountPct']] },
    { pattern: new RegExp(`\\bprice (?:is |of )?([A-Z]{3}) ${number}\\b`, 'gi'),
      fields: [['price_observation', 'amount'], ['discount_relation', 'price']], currency: true },
  ];
  for (const rule of numericRules) {
    for (const match of summary.matchAll(rule.pattern)) {
      const claim = match[0];
      checkedClaims.push(claim);
      const candidates = rule.fields.flatMap(([key, field]) => metrics
        .filter(m => m.key === key && citedKeys.has(key))
        .map(metric => ({ metric, field })));
      const available = candidates.filter(({ metric }) => metric.state === 'AVAILABLE');
      if (candidates.length === 0) {
        flag('DIRECT_METRIC_SUPPORT_MISSING', claim, 'No direct citation to a metric for this measurement.');
      } else if (available.length === 0) {
        flag('UNAVAILABLE_METRIC_CLAIM', claim, 'The cited measurement is unavailable.');
      } else {
        const value = Number(match[rule.currency ? 2 : 1].replaceAll(',', ''));
        const supported = available.some(({ metric, field }) =>
          metric.value?.[field] === value && (!rule.currency ||
            metric.value?.currency?.toUpperCase() === match[1].toUpperCase()));
        if (!supported) flag('NUMERIC_CLAIM_MISMATCH', claim,
          'Number or currency differs from the cited available measurement.');
      }
    }
  }

  const fresh = summary.match(/\b(?:(?:source(?: freshness)?|(?:source )?snapshot|data) (?:is |appears )?fresh|fresh source freshness)\b/i);
  if (fresh) {
    checkedClaims.push(fresh[0]);
    const metric = metrics.find(m => m.key === 'source_freshness' && citedKeys.has(m.key));
    if (!metric || metric.state !== 'AVAILABLE' || metric.value?.tier !== 'fresh') {
      flag('FRESHNESS_NOT_SUPPORTED', fresh[0], 'Requires a cited, available source_freshness metric with tier fresh.');
    }
  }
  const current = summary.match(/\b(?:information|data|price|rating) (?:is |are |remains? )(?:current|up[- ]to[- ]date|accurate)\b/i);
  if (current) {
    checkedClaims.push(current[0]);
    flag('FRESHNESS_SCOPE_OVERCLAIM', current[0],
      'Snapshot age does not establish current marketplace values or information accuracy.');
  }

  const pricingClaims = [
    /\b(?:pricing(?: strategy)?|price strategy|discount(?: strategy)?) (?:is |seems |appears )?(?:effective|successful|optimal)\b/gi,
    /\b(?:pricing|price|discount) (?:drives?|boosts?|increases?|causes?) (?:sales|conversions?|demand)\b/gi,
    /\b(?:raise|increase|lower|reduce) (?:the )?price to guarantee (?:sales|conversions?|demand)\b/gi,
  ];
  for (const pattern of pricingClaims) {
    for (const match of summary.matchAll(pattern)) {
      checkedClaims.push(match[0]);
      flag('PRICING_OUTCOME_NOT_ESTABLISHED', match[0],
        'Price/discount observations do not establish commercial effectiveness, causation, or guaranteed outcomes.');
    }
  }

  return {
    status: flags.length ? 'REVIEW_REQUIRED' : checkedClaims.length ? 'NO_RULE_FLAGS' : 'NOT_ASSESSED',
    checkedClaims,
    flags,
  };
}
