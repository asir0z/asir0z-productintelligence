// Maps a raw Amazon payload (as returned by the configured Apify actor) into
// PKG-01 shapes: a Listing, a Snapshot (raw payload preserved verbatim), a
// list of Evidence rows (each with provenance), and Reviews. Only generates
// evidence for fields actually present — never fabricates a value for a
// missing/ambiguous field.

import { marketplaceForUrl } from './amazon-input.js';
import { normalizeCurrencyCode } from './currency.js';

const SOURCE_TYPE = 'third_party_provider';
const SOURCE_METHOD = 'apify';

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function evidenceRow({ evidenceType, rawValue, normalizedValue, sourceReference, confidence = null }) {
  return {
    evidenceType,
    sourceType: SOURCE_TYPE,
    sourceMethod: SOURCE_METHOD,
    sourceReference: sourceReference ?? null,
    rawValue: rawValue === undefined ? null : rawValue,
    normalizedValue: normalizedValue === undefined ? null : normalizedValue,
    confidence,
    sensitivity: 'PUBLIC',
  };
}

const STAR_KEYS = ['1star', '2star', '3star', '4star', '5star'];

function percentageIncrement(value) {
  const text = String(value).trim().replace(/%$/, '');
  const decimals = text.includes('.') ? text.split('.')[1].length : 0;
  return 10 ** -decimals;
}

function decimalPlaces(value) {
  const text = String(value);
  if (/e/i.test(text)) return 6;
  return text.includes('.') ? text.split('.')[1].length : 0;
}

// Fraction-scale buckets: some actor builds report every bucket as a 0-1
// fraction instead of a percentage (a real junglee/amazon-crawler capture on
// 2026-10-03 returned {"5star":0.62,"4star":0.09,...}, totalling 1.0).
// Recognised only when all five are bare numbers in [0, 1] totalling
// approximately 1 -- a valid percentage distribution (total ~100) can never
// satisfy that, so the two scales are never confused. Values are converted to
// percentage points so every percent rule downstream is unchanged; the source
// fractions stay verbatim in the evidence row's rawValue.
function fractionScalePercentages(entries) {
  if (!entries.every((value) => isFiniteNumber(value) && value >= 0 && value <= 1)) return null;
  const total = entries.reduce((sum, value) => sum + value, 0);
  if (total < 0.95 || total > 1.05) return null;
  // JSON drops trailing zeros (0.10 -> 0.1), so one bucket's digits can
  // understate the provider's display precision; every bucket uses the
  // distribution's common (largest) decimal count.
  const decimals = Math.max(...entries.map(decimalPlaces));
  return {
    values: entries.map((value) => Number((value * 100).toFixed(Math.max(0, decimals - 2)))),
    incrementPercentagePoints: 10 ** (2 - decimals),
  };
}

function malformedRatingDistribution(reason) {
  return {
    schemaVersion: 'rating-distribution-v1',
    availability: 'MALFORMED',
    reason,
    sourceUnit: null,
    representedTotal: null,
    stars: null,
  };
}

// The configured actor's documented/observed numeric `starsBreakdown` values
// are percentages (normally summing to 100) or, in newer builds, 0-1 fractions
// (normally summing to 1; see fractionScalePercentages). Explicit `{ count }`
// entries are also accepted as a bounded source-drift shape. We never guess
// that bare numbers are counts merely because they happen to be integers.
export function normalizeStarsBreakdown(rawBreakdown) {
  if (!rawBreakdown || typeof rawBreakdown !== 'object' || Array.isArray(rawBreakdown)) {
    return malformedRatingDistribution('starsBreakdown is not an object');
  }

  const entries = STAR_KEYS.map((key) => rawBreakdown[key]);
  if (entries.some((value) => value === undefined || value === null)) {
    return malformedRatingDistribution('starsBreakdown does not contain all five star buckets');
  }

  const explicitCounts = entries.every(
    (value) => value && typeof value === 'object' && Number.isInteger(value.count) && value.count >= 0
  );
  const fraction = explicitCounts ? null : fractionScalePercentages(entries);
  const percentages = !fraction && entries.every((value) => {
    if (isFiniteNumber(value)) return value >= 0 && value <= 100;
    return typeof value === 'string' && /^\s*\d+(?:\.\d+)?%\s*$/.test(value);
  });

  if (!explicitCounts && !fraction && !percentages) {
    return malformedRatingDistribution('star buckets must all be percentages or explicit non-negative counts');
  }

  const sourceUnit = explicitCounts ? 'count' : 'percent';
  const sourceValues = fraction
    ? fraction.values
    : entries.map((value) =>
        explicitCounts ? value.count : typeof value === 'number' ? value : Number.parseFloat(value)
      );
  const increments = entries.map((value) =>
    explicitCounts ? null : fraction ? fraction.incrementPercentagePoints : percentageIncrement(value)
  );
  const sourceTotal = sourceValues.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(sourceTotal) || sourceTotal === 0) {
    return {
      schemaVersion: 'rating-distribution-v1',
      availability: 'EMPTY',
      reason: 'all five star buckets are zero',
      sourceUnit,
      representedTotal: explicitCounts ? 0 : null,
      stars: Object.fromEntries(
        STAR_KEYS.map((_, index) => [
          String(index + 1),
          {
            count: explicitCounts ? 0 : null,
            share: null,
            sourceValue: 0,
            roundingIncrementPercentagePoints: increments[index],
          },
        ])
      ),
    };
  }
  if (!explicitCounts && (sourceTotal < 95 || sourceTotal > 105)) {
    return malformedRatingDistribution('percentage star buckets do not total approximately 100');
  }

  // Provider percentages can total 99/101 because display values are rounded;
  // renormalization makes downstream arithmetic coherent while source values
  // remain preserved in rawValue.
  const stars = Object.fromEntries(
    sourceValues.map((value, index) => [
      String(index + 1),
      {
        count: explicitCounts ? value : null,
        share: Math.round((value / sourceTotal) * 1_000_000) / 1_000_000,
        sourceValue: value,
        roundingIncrementPercentagePoints: increments[index],
      },
    ])
  );

  return {
    schemaVersion: 'rating-distribution-v1',
    availability: 'AVAILABLE',
    reason: null,
    sourceUnit,
    representedTotal: explicitCounts ? sourceTotal : null,
    stars,
  };
}

// options.sourceReference: an opaque reference to the acquisition (e.g. an
// Apify run/dataset id) to attach to every evidence row's provenance.
export function normalizeAmazonPayload(rawPayload, identity, options = {}) {
  const raw = rawPayload ?? {};
  const sourceReference = options.sourceReference ?? null;
  const evidence = [];

  // Storefront context for currency symbols: the page the actor actually
  // scraped (payload url) first, then the requested identity's marketplace.
  const currencyMarketplace =
    marketplaceForUrl(raw.url) ??
    (identity?.marketplace && identity.marketplace !== 'UNKNOWN' ? identity.marketplace : null);
  const priceCurrency = (money) =>
    money && isFiniteNumber(money.value) ? normalizeCurrencyCode(money.currency, currencyMarketplace) : null;

  const listing = {
    platform: 'amazon',
    externalId: identity.asin,
    canonicalUrl: identity.canonicalUrl ?? (typeof raw.url === 'string' ? raw.url : null),
    title: typeof raw.title === 'string' ? raw.title : null,
    brand: typeof raw.brand === 'string' ? raw.brand : null,
    status: 'active',
  };

  if (listing.title) {
    evidence.push(
      evidenceRow({ evidenceType: 'listing_title', rawValue: raw.title, normalizedValue: raw.title, sourceReference })
    );
  }

  if (listing.brand) {
    evidence.push(
      evidenceRow({ evidenceType: 'brand', rawValue: raw.brand, normalizedValue: raw.brand, sourceReference })
    );
  }

  // Price: only normalize when the source gives an unambiguous numeric
  // amount + currency. The currency is normalized to an ISO 4217 code
  // (currency.js: the actor reports symbols such as "$"); a symbol that cannot
  // be resolved without guessing, or a localized/formatted-only price, stays
  // raw-only. rawValue always keeps the source value verbatim.
  const priceIso = priceCurrency(raw.price);
  if (priceIso) {
    evidence.push(
      evidenceRow({
        evidenceType: 'price',
        rawValue: raw.price,
        normalizedValue: { amount: raw.price.value, currency: priceIso },
        sourceReference,
      })
    );
  } else if (raw.price !== undefined && raw.price !== null) {
    evidence.push(evidenceRow({ evidenceType: 'price', rawValue: raw.price, normalizedValue: null, sourceReference }));
  }

  // List price (pre-discount reference price) — same rule as price: only
  // normalize an unambiguous numeric amount + currency, DOC-CONFIRMED field
  // (see capabilities.js), never fabricated when absent.
  const listPriceIso = priceCurrency(raw.listPrice);
  if (listPriceIso) {
    evidence.push(
      evidenceRow({
        evidenceType: 'list_price',
        rawValue: raw.listPrice,
        normalizedValue: { amount: raw.listPrice.value, currency: listPriceIso },
        sourceReference,
      })
    );
  } else if (raw.listPrice !== undefined && raw.listPrice !== null) {
    evidence.push(
      evidenceRow({ evidenceType: 'list_price', rawValue: raw.listPrice, normalizedValue: null, sourceReference })
    );
  }

  // Rating/review count: never coerce "", "N/A", or null to 0.
  if (isFiniteNumber(raw.stars)) {
    evidence.push(
      evidenceRow({ evidenceType: 'rating', rawValue: raw.stars, normalizedValue: raw.stars, sourceReference })
    );
  }
  if (isFiniteNumber(raw.reviewsCount)) {
    evidence.push(
      evidenceRow({
        evidenceType: 'review_count',
        rawValue: raw.reviewsCount,
        normalizedValue: raw.reviewsCount,
        sourceReference,
      })
    );
  }

  if (raw.starsBreakdown !== undefined && raw.starsBreakdown !== null) {
    evidence.push(
      evidenceRow({
        evidenceType: 'rating_distribution',
        rawValue: raw.starsBreakdown,
        normalizedValue: normalizeStarsBreakdown(raw.starsBreakdown),
        sourceReference,
      })
    );
  }

  // Public actor documentation defines this as a product-level answered
  // question count. Keep it as source evidence; no derived metric is needed.
  if (Number.isInteger(raw.answeredQuestions) && raw.answeredQuestions >= 0) {
    evidence.push(
      evidenceRow({
        evidenceType: 'answered_questions',
        rawValue: raw.answeredQuestions,
        normalizedValue: raw.answeredQuestions,
        sourceReference,
      })
    );
  } else if (raw.answeredQuestions !== undefined && raw.answeredQuestions !== null) {
    evidence.push(
      evidenceRow({
        evidenceType: 'answered_questions',
        rawValue: raw.answeredQuestions,
        normalizedValue: null,
        sourceReference,
      })
    );
  }

  if (typeof raw.inStock === 'boolean') {
    evidence.push(
      evidenceRow({
        evidenceType: 'availability',
        rawValue: raw.inStockText ?? raw.inStock,
        normalizedValue: raw.inStock,
        sourceReference,
      })
    );
  }

  if (Array.isArray(raw.features) && raw.features.length > 0) {
    evidence.push(
      evidenceRow({ evidenceType: 'features', rawValue: raw.features, normalizedValue: raw.features, sourceReference })
    );
  }

  if (Array.isArray(raw.bestsellerRanks) && raw.bestsellerRanks.length > 0) {
    evidence.push(
      evidenceRow({
        evidenceType: 'category_rank',
        rawValue: raw.bestsellerRanks,
        normalizedValue: raw.bestsellerRanks,
        sourceReference,
      })
    );
  }

  if (typeof raw.breadCrumbs === 'string' && raw.breadCrumbs.length > 0) {
    evidence.push(
      evidenceRow({ evidenceType: 'category', rawValue: raw.breadCrumbs, normalizedValue: raw.breadCrumbs, sourceReference })
    );
  }

  if (Array.isArray(raw.variantAsins) && raw.variantAsins.length > 0) {
    evidence.push(
      evidenceRow({
        evidenceType: 'variants',
        rawValue: { variantAsins: raw.variantAsins, variantAttributes: raw.variantAttributes ?? null },
        normalizedValue: raw.variantAsins,
        sourceReference,
      })
    );
  }

  if (raw.seller && typeof raw.seller === 'object') {
    // Seller is business/public info about the merchant, not customer PII.
    evidence.push(
      evidenceRow({ evidenceType: 'seller', rawValue: raw.seller, normalizedValue: raw.seller.name ?? null, sourceReference })
    );
  }

  if (typeof raw.thumbnailImage === 'string') {
    evidence.push(
      evidenceRow({ evidenceType: 'images', rawValue: raw.thumbnailImage, normalizedValue: raw.thumbnailImage, sourceReference })
    );
  }

  // Provider-generated AI review summary — explicitly NOT raw customer
  // review evidence. Kept as its own evidence_type so it can never be
  // conflated with a real Review row.
  if (raw.aiReviewsSummary && typeof raw.aiReviewsSummary === 'object') {
    const keywords = Array.isArray(raw.aiReviewsSummary.keywords) ? raw.aiReviewsSummary.keywords : [];
    evidence.push(
      evidenceRow({
        evidenceType: 'provider_review_summary',
        rawValue: raw.aiReviewsSummary,
        normalizedValue: { text: raw.aiReviewsSummary.text ?? null, themeCount: keywords.length },
        sourceReference,
      })
    );

    // Per-theme customer-review evidence, one row per keyword. Previously
    // discarded entirely (only the single aggregate `text` above was kept) —
    // see workflows/Product_Intelligence.json's "Prepare AI Input" Code node,
    // which already consumes `keywords[].partialReviews` in production, proof
    // this is real acquired data, not a hypothetical field. `partialReviews`
    // are quoted customer-review fragments the source actor clustered under
    // this theme+sentiment; still NOT a full raw Review row (no id/date/
    // verified-purchase — see AMAZON_CAPABILITIES.raw_reviews: UNSUPPORTED),
    // but real quoted evidence, not a fabricated summary.
    for (const keyword of keywords) {
      if (!keyword || typeof keyword !== 'object' || typeof keyword.name !== 'string' || keyword.name === '') continue;
      const quotes = Array.isArray(keyword.partialReviews)
        ? keyword.partialReviews.filter((q) => typeof q === 'string' && q.trim() !== '')
        : [];
      evidence.push(
        evidenceRow({
          evidenceType: 'customer_review_theme',
          rawValue: keyword,
          normalizedValue: {
            theme: keyword.name,
            sentiment: typeof keyword.sentiment === 'string' ? keyword.sentiment : null,
            summary: typeof keyword.text === 'string' ? keyword.text : null,
            quotes,
          },
          sourceReference,
        })
      );
    }
  }

  // PKG-02 finding: this source is SUMMARY_ONLY — no raw per-review data
  // (rating/date/id/verified-purchase) is available. Reviews intentionally
  // stay empty rather than being fabricated from aiReviewsSummary text.
  const reviews = [];

  return {
    listing,
    snapshot: { rawPayload: raw },
    evidence,
    reviews,
  };
}
