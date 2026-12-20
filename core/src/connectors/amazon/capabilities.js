import { assertValidCapabilityMatrix } from '../marketplace-connector.js';

// Reflects PKG-02 discovery against the currently configured Apify actor
// (junglee/amazon-crawler, "Amazon Product Scraper") as actually used in
// workflows/Product_Intelligence.json — see
// docs/planning/PRODUCT-INTELLIGENCE-V1-AMAZON-VERTICAL-SLICE-PLAN.md for the
// full evidence trail. Two confidence tiers went into this matrix:
//
//   CODE-CONFIRMED   — field is read by the real, working n8n workflow today
//                       (title, price, rating, review_count, brand,
//                       availability, features, provider_review_summary)
//   DOC-CONFIRMED    — field is documented on the actor's public Apify Store
//                       page but not currently consumed anywhere in this repo
//                       (images, category, rank, variants, seller, list_price)
//
// Both are marked SUPPORTED — the normalizer below attempts to map either
// kind whenever present in a payload, gracefully producing null/no evidence
// row when absent. raw_reviews (a full per-review row: id/date/rating/
// verified-purchase) is the one capability with genuine conflicting evidence
// (see AMAZON-CONNECTOR-README.md) and is conservatively UNSUPPORTED.
//
// customer_review_themes is CODE-CONFIRMED separately from raw_reviews: it is
// NOT a full review row, but `aiReviewsSummary.keywords[].partialReviews` —
// quoted customer-review fragments clustered per theme+sentiment by the
// source actor — is real acquired data (proven by
// workflows/Product_Intelligence.json's "Prepare AI Input" node, which
// already reads it in production) and was previously discarded by this
// normalizer. See amazon-normalizer.js's per-keyword loop.
export const AMAZON_CAPABILITIES = assertValidCapabilityMatrix({
  listing_identity: 'SUPPORTED',
  title: 'SUPPORTED',
  price: 'SUPPORTED',
  list_price: 'SUPPORTED',
  currency: 'SUPPORTED',
  rating: 'SUPPORTED',
  review_count: 'SUPPORTED',
  rating_distribution: 'SUPPORTED',
  answered_questions: 'SUPPORTED',
  raw_reviews: 'UNSUPPORTED',
  provider_review_summary: 'SUPPORTED',
  customer_review_themes: 'SUPPORTED',
  images: 'SUPPORTED',
  features: 'SUPPORTED',
  availability: 'SUPPORTED',
  category: 'SUPPORTED',
  rank: 'SUPPORTED',
  variants: 'SUPPORTED',
  seller: 'SUPPORTED',
  brand: 'SUPPORTED',
});
