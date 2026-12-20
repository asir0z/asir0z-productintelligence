// A CustomerTheme is OBSERVED-tier Voice-of-Customer evidence: a recurring
// theme the source actor clustered from real customer reviews, with the
// sentiment it assigned and the quoted review fragments (`quotes`) that
// support it. It is deterministic and evidence-cited — never AI-generated —
// exactly like Metric/Finding. An IntelligenceProvider may read a set of
// CustomerThemes to produce INFERRED/RECOMMENDED IntelligenceInsights, but
// never the other way around (see intelligence/intelligence-provider.js).
export const CUSTOMER_THEME_SENTIMENTS = ['positive', 'negative', 'mixed', 'neutral'];

export function createCustomerTheme({ theme, sentiment = null, summary = null, quotes = [], evidenceId }) {
  if (typeof theme !== 'string' || theme === '') {
    throw new Error('createCustomerTheme requires a non-empty theme');
  }
  if (sentiment !== null && !CUSTOMER_THEME_SENTIMENTS.includes(sentiment)) {
    throw new Error(`createCustomerTheme: invalid sentiment "${sentiment}" for theme "${theme}"`);
  }
  if (!Array.isArray(quotes)) {
    throw new Error(`createCustomerTheme: quotes must be an array for theme "${theme}"`);
  }
  if (typeof evidenceId !== 'string' || evidenceId === '') {
    throw new Error(`createCustomerTheme: "${theme}" must cite an evidence id`);
  }
  return {
    theme,
    sentiment,
    summary,
    quotes,
    quoteCount: quotes.length,
    evidenceId,
  };
}
