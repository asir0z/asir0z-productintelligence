# Amazon connector — PKG-02 capability discovery

## Question

Does the currently configured Apify acquisition path return raw, per-review customer data, or only a provider-generated summary?

## Evidence gathered

**Tier 3 (repo evidence, strongest available):** `workflows/Product_Intelligence.json` node `Run Amazon Actor` calls Apify actor `junglee/Amazon-crawler` (actor id `BG3WDrGdteHgZgbPK`, cached name "Amazon Product Scraper") with input `{ categoryOrProductUrls: [{ url }], maxReviews }`. The downstream `Prepare AI Input` node reads only `p.aiReviewsSummary.text` and `p.aiReviewsSummary.keywords[].{name, sentiment, text, partialReviews[]}` — never anything resembling a per-review object with `rating`/`date`/`id`/`verified_purchase`.

**Tier 4 (public documentation, official actor page, fetched 2026-08-14):** `apify.com/junglee/amazon-crawler` documents this actor as returning **product-level data only** — `reviewsCount` and `starsBreakdown` as aggregates, no individual review text/ratings/reviewer details, and **no `aiReviewsSummary` field at all** in its shown sample output. The page pricing: pay-per-event, **$3.00 / 1,000 results** (not free). The same page links a *separate* actor, `lhotanok/amazon-reviews-scraper`, specifically for individual review extraction — implying the base product actor is not meant to return raw reviews.

## Discrepancy, reported honestly

These two sources disagree on whether `aiReviewsSummary` exists at all — the repo's own working code uses it; the public store page doesn't mention it. Neither an existing saved payload nor n8n's execution history (blocked — n8n is running locally but its REST API requires a login I don't have; Apify credentials live only in n8n's internal credential store, never in `.env`) could resolve this further within PKG-02. I did not perform a live Apify run: no path to one exists without credentials I don't have, and a real run would cost money that wasn't pre-approved anyway.

Both sources **agree** on the one fact that actually matters here: neither shows any evidence of structured per-review fields (`rating`, `review_date`, `verified_purchase`, a stable review id) anywhere.

## Classification

```
SUMMARY_ONLY
```

`aiReviewsSummary` (if truly present in live output, per the repo's own working code) is a **provider-generated, AI-derived summary** — not raw customer review data. It is normalized into a single `provider_review_summary` evidence row, never into `Review` rows. See `docs/planning/PRODUCT-INTELLIGENCE-V1-AMAZON-VERTICAL-SLICE-PLAN.md` for how this feeds the wider plan.

## PKG-03 status: live adapter built, live validation blocked

The live adapter (`apify-source.js`) is fully implemented and offline-tested (mocked HTTP, 41/41 tests passing repo-wide) — it constructs the same `{categoryOrProductUrls, maxReviews}` request the working n8n workflow uses, prefers reusing an existing completed run's dataset over starting a new one, and refuses to start a new (billable) run unless explicitly told to (`options.allowNewRun`).

**No live call has been made.** PKG-03 re-checked both possible credential paths and both remain closed:
- `APIFY_TOKEN` is not set in this environment.
- n8n's REST API (`localhost:5678/rest/...`) still returns 401 — no login credential available to this session.

**To unblock:** set `APIFY_TOKEN` as an environment variable in your own terminal (not pasted into chat), then run:
```
APIFY_TOKEN=... npm run inspect-amazon -- <amazon-url-or-asin> --json
```
This will only check for a reusable existing run — it deliberately cannot trigger a new (billable, ~$0.003/result) run on its own; the CLI doesn't expose `allowNewRun`. That's intentional friction against an accidental charge. Starting a real new run requires a small explicit code change (`acquireOptions: { allowNewRun: true }` in `inspectAmazonProduct`) made only after you've approved it.

## Observation time and freshness

`provenance.sourceObservedAt` may carry an exact original observation timestamp
when a source actually provides one. It is distinct from SQLite `captured_at`,
which records when Lagrange ingested the observation. The deterministic analyzer
requires `sourceObservedAt` explicitly; a local import timestamp cannot make old
source data fresh. Missing, malformed, or future source times yield UNAVAILABLE.

The current Apify adapter does not establish a per-product original observation
time. Run `startedAt` / `finishedAt` metadata is not substituted for that timestamp.

Reuse of an existing Apify run is gated separately, by an explicit capture
freshness policy (`capture-freshness.js`): the run is reused only when its
`startedAt` is within `PI_CORE_CAPTURE_TTL_HOURS` (default 24h). Deciding from
`startedAt` is conservative, since the product was observed no earlier than
that. A stale or unknown-age run holding the product is a `STALE_CAPTURE`
failure when `allowNewRun` is off, and is replaced by one new run when it is
on. The gate only decides whether data may be used. It does not feed the
analyzer's `source_freshness` metric.
Fixture fetches construct explicitly synthetic observations and provide their
simulated observation time. No acquisition or provider call is needed to validate
this distinction (`core/test/source-observation-time.test.js`).
