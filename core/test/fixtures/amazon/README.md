# Amazon test fixtures

## Provenance

**Not a captured live Apify run.** PKG-02 had no working Apify credential path available (n8n's own credential store is the only place the token lives — see `core/src/connectors/amazon/README.md` — and no saved payload/execution artifact existed in the repo). `raw-product.json` is instead a composite reconstruction built from two real, cited evidence sources:

1. Fields actually read by the working workflow: `workflows/Product_Intelligence.json` → `Prepare AI Input` node reads `title, brand, asin, price.value, price.currency, inStock, stars, reviewsCount, starsBreakdown, aiReviewsSummary.text, aiReviewsSummary.keywords[].{name,sentiment,text,partialReviews}, features`.
2. Fields documented on the actor's public Apify Store page (`apify.com/junglee/amazon-crawler`, fetched 2026-08-14): `listPrice, shippingPrice, inStockText, answeredQuestions, description, thumbnailImage, breadCrumbs, variantAsins, variantAttributes, delivery, fastestDelivery, returnPolicy, support, seller{name,id,url,reviewsCount,averageRating}, bestsellerRanks, locationText`.

`starsBreakdown` is the observed provider percentage shape: five numeric
`{5star, 4star, 3star, 2star, 1star}` buckets totaling approximately 100.
Tests additionally cover an explicit `{count}`-per-bucket drift shape; bare
numeric buckets are never guessed to be counts.

Normalization retains each percentage bucket's displayed value and decimal
increment. Deterministic rating-consistency analysis treats the displayed
bucket as nearest-increment rounded (for example, integer `62` means a latent
`61.5%..62.5%`) and enforces that the five latent shares sum to exactly 100%.

Field **names** are real; the specific product/seller/review **values** are entirely invented placeholders. `raw-product-sparse.json` is a deliberately minimal payload for testing missing/UNKNOWN-field behavior. `raw-product-second-capture.json` is `raw-product.json` for the **same** ASIN with only `price`, `stars`, `reviewsCount` (and the resulting discount / bestseller rank) moved — it exercises deterministic change detection between two consecutive analyses (`src/analysis/analysis-diff.js`).

`raw-product-fraction-breakdown.json` is `raw-product.json` with only `starsBreakdown` rewritten as 0-1 fractions (summing to 1.0), the shape a real junglee/amazon-crawler capture returned on 2026-10-03. It is a regression fixture for fraction-scale normalization (`core/test/fraction-breakdown-fixture.test.js`); values remain synthetic.

`raw-product-currency-symbol.json` is `raw-product.json` with `price.currency` and `listPrice.currency` set to the display symbol `"$"`, as real junglee/amazon-crawler captures report them (2026-10-03). It is a regression fixture for ISO currency normalization (`core/test/currency-normalization.test.js`); values remain synthetic.

## Sanitization

No credentials, tokens, account IDs, or real reviewer identity appear in these fixtures — the source evidence itself never contained any (see the capability discovery note for why: this source returns no per-reviewer data at all). `seller.id` is a fake placeholder, not a real Amazon merchant ID.

## Purpose

Let `core/src/connectors/amazon` and its tests run fully offline, deterministically, with no Apify credential, network access, or cost.
