// TIER A-CAPABILITIES — GOLDEN MICRO DATASET for the 2026-09-15 level-up
// sprint (Voice of Customer, Competitor Intelligence, Decision Intelligence,
// IntelligenceProvider graceful degradation).
//
// Same discipline as scenarios/golden.js: every expectation is derived HERE
// by construction from the synthetic input, never from Lagrange's own
// output, and every scenario is driven through Core's real entrypoints
// (runAmazonReport / compareAmazonProducts / decideAmazonProduct) against a
// disposable SQLite file. Fixture-only, zero cost, zero network.

export const SEED = 20260915;
export const TIER = 'A-capabilities';

// Two deliberately distinct star-count populations reused across scenarios —
// values chosen so tier boundaries aren't close calls (see distribution.js's
// expectedRatingTier/expectedSatisfaction thresholds).
export const STRONG_COUNTS = [3, 4, 8, 85, 400]; // ~4.75 stars, satisfiedShare ~0.97 -> strong
export const WEAK_COUNTS = [60, 60, 60, 60, 60]; // 3.0 stars, satisfiedShare 0.4 -> weak

export const PACKAGING_COMPLAINT_THEME = {
  name: 'packaging',
  sentiment: 'negative',
  text: 'Multiple customers reported the box arriving damaged.',
  partialReviews: ['Arrived with a cracked lid, packaging was too thin.', 'Box was crushed in transit.'],
};
export const CRAFTSMANSHIP_PRAISE_THEME = {
  name: 'craftsmanship',
  sentiment: 'positive',
  text: 'Customers repeatedly praise the handmade quality.',
  partialReviews: ['Beautiful handmade work!', 'Exceeded my expectations.', 'Gorgeous craftsmanship.'],
};
export const SIZING_SINGLE_MENTION_THEME = {
  name: 'sizing',
  sentiment: 'mixed',
  text: 'One customer found it larger than expected.',
  partialReviews: ['Bigger than I thought it would be.'],
};

// ---------------------------------------------------------------------------
// Voice of Customer — single-product scenarios (through runAmazonReport)
// ---------------------------------------------------------------------------
export const VOC_SCENARIOS = [
  {
    key: 'VOC-rich-themes',
    title: 'VoC A — three themes: one recurring complaint, one recurring praise, one single-mention (no finding)',
    asin: 'B0VOCGOLD1',
    brand: 'Demo Samplebrand',
    title_: 'Demo Handmade Ceramic Mug',
    counts: STRONG_COUNTS,
    price: 24.99,
    reviewThemes: [PACKAGING_COMPLAINT_THEME, CRAFTSMANSHIP_PRAISE_THEME, SIZING_SINGLE_MENTION_THEME],
    expect: {
      themeCount: 3,
      quotedThemeCount: 3,
      bySentiment: { positive: 1, negative: 1, mixed: 1, neutral: 0, unknown: 0 },
      complaintThemes: ['packaging'],
      praiseThemes: ['craftsmanship'],
      noFindingThemes: ['sizing'],
    },
  },
  {
    key: 'VOC-missing-evidence',
    title: 'VoC B — zero review-theme evidence: missing != no complaints',
    asin: 'B0VOCGOLD2',
    counts: WEAK_COUNTS,
    price: 19.99,
    reviewThemes: null, // deliberately absent
    expect: { themeCount: 0, coverageUnavailable: true },
  },
];

// ---------------------------------------------------------------------------
// Competitor Intelligence — N-product scenarios (through compareAmazonProducts)
// ---------------------------------------------------------------------------
export const COMPETITOR_SCENARIOS = [
  {
    key: 'CMP-clear-leader',
    title: 'Competitor A — fully comparable 2-product set, unambiguous leader on price and rating',
    subjects: [
      { asin: 'B0CMPGOLD1', counts: STRONG_COUNTS, price: 19.99, currency: 'USD' },
      { asin: 'B0CMPGOLD2', counts: WEAK_COUNTS, price: 24.99, currency: 'USD' },
    ],
    expect: { ratingLeaderIndex: 0, priceLeaderIndex: 0, ratingState: 'AVAILABLE', priceState: 'AVAILABLE' },
  },
  {
    key: 'CMP-partial-evidence',
    title: 'Competitor B — one subject missing price entirely: PARTIAL, no fabricated leader',
    subjects: [
      { asin: 'B0CMPGOLD3', counts: STRONG_COUNTS, price: 19.99, currency: 'USD' },
      { asin: 'B0CMPGOLD4', counts: STRONG_COUNTS, omit: ['price'] },
    ],
    expect: { priceState: 'PARTIAL', priceLeaderIndex: null },
  },
  {
    key: 'CMP-contradictory-currency',
    title: 'Competitor C — mismatched currencies: both present, but explicitly not comparable',
    subjects: [
      { asin: 'B0CMPGOLD5', counts: STRONG_COUNTS, price: 19.99, currency: 'USD' },
      { asin: 'B0CMPGOLD6', counts: STRONG_COUNTS, price: 18.5, currency: 'EUR' },
    ],
    expect: { priceState: 'AVAILABLE', priceLeaderIndex: null, priceNotComparable: true },
  },
];

// ---------------------------------------------------------------------------
// Decision Intelligence — converges Product+Temporal+Competitor+VoC
// (through decideAmazonProduct)
// ---------------------------------------------------------------------------
export const DECISION_SCENARIOS = [
  {
    key: 'DEC-high-confidence',
    title: 'Decision A — complaint + competitor disadvantage on customer_satisfaction => HIGH',
    subject: { asin: 'B0DECGOLD1', counts: WEAK_COUNTS, price: 24.99, reviewThemes: [PACKAGING_COMPLAINT_THEME] },
    competitors: [{ asin: 'B0DECGOLD2', counts: STRONG_COUNTS, price: 24.99 }],
    expect: { hasHighConfidenceItem: true, competitorUsed: true },
  },
  {
    key: 'DEC-medium-no-competitor',
    title: 'Decision B — complaint, no competitor provided => MEDIUM, explicit missing evidence',
    subject: { asin: 'B0DECGOLD3', counts: WEAK_COUNTS, price: 24.99, reviewThemes: [PACKAGING_COMPLAINT_THEME] },
    competitors: [],
    expect: { hasMediumConfidenceItem: true, competitorUsed: false, itemHasMissingEvidence: true },
  },
  {
    key: 'DEC-absence-not-evidence-of-absence',
    title: 'Decision C — zero VoC/competitor/temporal input => zero items, but 3 explicit global missing-evidence entries',
    subject: { asin: 'B0DECGOLD4', counts: STRONG_COUNTS, price: 24.99, reviewThemes: null },
    competitors: [],
    expect: { zeroItems: true, globalMissingEvidenceCount: 3, competitorUsed: false, customerUsed: false, temporalUsed: false },
  },
];

// ---------------------------------------------------------------------------
// IntelligenceProvider graceful degradation — through the REAL
// analyzeAmazonProduct/runAmazonReport pipeline, not just a unit test double.
// ---------------------------------------------------------------------------
export const PROVIDER_SCENARIOS = [
  {
    key: 'PROVIDER-throws-degrades',
    title: 'Provider A — a throwing provider degrades to zero insights; deterministic metrics/findings unaffected',
    asin: 'B0PROVGLD1', // ASIN_PATTERN requires exactly 10 chars
    counts: STRONG_COUNTS,
    price: 24.99,
    reviewThemes: [PACKAGING_COMPLAINT_THEME],
    provider: {
      name: 'chaos-monkey',
      async analyze() {
        throw new Error('simulated provider outage');
      },
    },
  },
  {
    key: 'PROVIDER-malformed-response',
    title: 'Provider B — a provider returning a non-array/garbage insights field still degrades cleanly, never crashes',
    asin: 'B0PROVGLD2', // ASIN_PATTERN requires exactly 10 chars
    counts: STRONG_COUNTS,
    price: 24.99,
    provider: {
      name: 'garbage-in',
      async analyze() {
        return { insights: 'not-an-array' }; // malformed on purpose
      },
    },
  },
];
