export const VALUE_TYPES = ['NUMBER', 'PERCENTAGE', 'COUNT', 'CURRENCY', 'SCORE', 'RATIO', 'CLASSIFICATION', 'TEXT'];
export const DIRECTIONALITY = ['HIGHER_IS_BETTER', 'LOWER_IS_BETTER', 'CONTEXT_DEPENDENT', 'NEUTRAL'];
export const SCOPE = ['PRODUCT', 'CUSTOMER', 'COMPETITOR', 'TEMPORAL'];

const REGISTRY = new Map();

export function registerMetricDefinition(def) {
  if (!def.key || typeof def.key !== 'string') throw new Error('Metric definition requires a string key');
  if (REGISTRY.has(def.key)) throw new Error(`Duplicate metric key: ${def.key}`);
  
  const definition = {
    key: def.key,
    label: def.label || def.key,
    description: def.description || '',
    unit: def.unit || null,
    valueType: def.valueType || 'NUMBER',
    directionality: def.directionality || 'NEUTRAL',
    scope: def.scope || 'PRODUCT',
    temporalSemantics: def.temporalSemantics || 'SNAPSHOT', // SNAPSHOT, DELTA, HISTORY
    comparisonSemantics: def.comparisonSemantics || 'ABSOLUTE', // ABSOLUTE, RELATIVE
    defaultKpiContexts: def.defaultKpiContexts || [], // KPIs are context-dependent, not global booleans
    // Optional first-party metric family: the evidence type that makes this
    // metric applicable (see metric-applicability.js). null = core metric,
    // applicable to every product analysis.
    evidenceFamily: def.evidenceFamily || null,
  };
  
  if (!VALUE_TYPES.includes(definition.valueType)) throw new Error(`Invalid valueType: ${definition.valueType}`);
  if (!DIRECTIONALITY.includes(definition.directionality)) throw new Error(`Invalid directionality: ${definition.directionality}`);
  if (!SCOPE.includes(definition.scope)) throw new Error(`Invalid scope: ${definition.scope}`);

  REGISTRY.set(definition.key, definition);
  return definition;
}

export function getMetricDefinition(key) {
  return REGISTRY.get(key) || null;
}

export function getAllMetricDefinitions() {
  return Array.from(REGISTRY.values());
}

export function assertKnownMetricKey(key) {
  if (!REGISTRY.has(key)) {
    throw new Error(`Unknown verification metric key: ${key}`);
  }
}

// Initial Registry Load
[
  { key: 'price_observation', label: 'Price observation', valueType: 'CURRENCY', directionality: 'CONTEXT_DEPENDENT' },
  { key: 'rating_quality', label: 'Rating quality', unit: 'stars', valueType: 'SCORE', directionality: 'HIGHER_IS_BETTER' },
  { key: 'review_volume', label: 'Review volume', unit: 'reviews', valueType: 'COUNT', directionality: 'HIGHER_IS_BETTER' },
  { key: 'customer_satisfaction', label: 'Customer satisfaction', unit: 'ratio', valueType: 'RATIO', directionality: 'HIGHER_IS_BETTER', defaultKpiContexts: ['PRODUCT_HEALTH'] },
  { key: 'answered_question_count', label: 'Answered question count', unit: 'questions', valueType: 'COUNT', directionality: 'NEUTRAL' },
  { key: 'rating_polarization', label: 'Rating polarization', unit: 'ratio', valueType: 'RATIO', directionality: 'CONTEXT_DEPENDENT' },
  { key: 'rating_distribution_consistency', label: 'Aggregate rating / distribution consistency', unit: 'rating_points', valueType: 'CLASSIFICATION', directionality: 'NEUTRAL' },
  { key: 'distribution_count_coverage', label: 'Star-distribution review coverage', unit: 'reviews', valueType: 'COUNT', directionality: 'NEUTRAL' },
  { key: 'discount_relation', label: 'Discount vs list price', unit: 'percent', valueType: 'PERCENTAGE', directionality: 'HIGHER_IS_BETTER' },
  { key: 'price_list_price_coherence', label: 'Price vs list-price coherence', valueType: 'CLASSIFICATION', directionality: 'NEUTRAL' },
  { key: 'data_completeness', label: 'Data completeness', valueType: 'RATIO', directionality: 'HIGHER_IS_BETTER' },
  { key: 'seller_availability', label: 'Seller availability', valueType: 'TEXT', directionality: 'NEUTRAL' },
  { key: 'rating_review_consistency', label: 'Rating / review-count consistency', valueType: 'CLASSIFICATION', directionality: 'NEUTRAL' },
  { key: 'source_freshness', label: 'Source freshness', unit: 'hours', valueType: 'NUMBER', directionality: 'LOWER_IS_BETTER' },
  { key: 'customer_theme_coverage', label: 'Customer theme coverage', valueType: 'COUNT', directionality: 'HIGHER_IS_BETTER' },
  { key: 'units_sold', label: 'Units sold', unit: 'units', valueType: 'COUNT', directionality: 'HIGHER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'operational_sales' },
  { key: 'gross_revenue', label: 'Gross revenue', valueType: 'CURRENCY', directionality: 'HIGHER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'operational_sales' },
  { key: 'return_rate', label: 'Return rate', unit: 'percent', valueType: 'PERCENTAGE', directionality: 'LOWER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'operational_sales' },
  // Storefront funnel (PRODUCT_PERIOD_FUNNEL, one source series; see
  // domain/storefront-funnel.js). Counts are source-defined period totals and
  // carry no business judgment; rates name their numerator and denominator.
  { key: 'storefront_impressions', label: 'Storefront impressions', unit: 'impressions', valueType: 'COUNT', directionality: 'NEUTRAL', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel',
    description: 'Source-defined product/listing exposure observations summed over one source series. Not unique viewers; not demand.' },
  { key: 'storefront_sessions', label: 'Storefront sessions', unit: 'sessions', valueType: 'COUNT', directionality: 'NEUTRAL', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel',
    description: 'Source-defined aggregate sessions associated with the product, summed over one source series. Sessions are not unique people.' },
  { key: 'product_view_count', label: 'Product views', unit: 'views', valueType: 'COUNT', directionality: 'NEUTRAL', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel',
    description: 'Observed product/detail-page views summed over one source series.' },
  { key: 'add_to_cart_count', label: 'Add-to-cart count', unit: 'events', valueType: 'COUNT', directionality: 'NEUTRAL', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel',
    description: 'Observed add-to-cart events summed over one source series.' },
  { key: 'checkout_start_count', label: 'Checkout starts', unit: 'events', valueType: 'COUNT', directionality: 'NEUTRAL', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel',
    description: 'Observed checkout starts summed over one source series.' },
  { key: 'purchase_count', label: 'Purchase count', unit: 'purchases', valueType: 'COUNT', directionality: 'NEUTRAL', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel',
    description: 'Observed completed purchases/conversions summed over one source series. Not unique customers; not revenue.' },
  { key: 'view_to_cart_rate', label: 'View-to-cart rate', unit: 'ratio', valueType: 'RATIO', directionality: 'HIGHER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel', comparisonSemantics: 'RELATIVE',
    description: 'sum(addToCart) / sum(productViews) over one source series. Observational; says nothing about why.' },
  { key: 'cart_to_checkout_rate', label: 'Cart-to-checkout rate', unit: 'ratio', valueType: 'RATIO', directionality: 'HIGHER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel', comparisonSemantics: 'RELATIVE',
    description: 'sum(checkoutStarts) / sum(addToCart) over one source series. Observational; says nothing about why.' },
  { key: 'checkout_to_purchase_rate', label: 'Checkout-to-purchase rate', unit: 'ratio', valueType: 'RATIO', directionality: 'HIGHER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel', comparisonSemantics: 'RELATIVE',
    description: 'sum(purchases) / sum(checkoutStarts) over one source series. Observational; says nothing about why.' },
  { key: 'session_to_purchase_rate', label: 'Session-to-purchase rate', unit: 'ratio', valueType: 'RATIO', directionality: 'HIGHER_IS_BETTER', temporalSemantics: 'DELTA', evidenceFamily: 'storefront_funnel', comparisonSemantics: 'RELATIVE',
    description: 'sum(purchases) / sum(sessions) over one source series. Observed conversion, not attribution to any product feature.' },
].forEach(registerMetricDefinition);
