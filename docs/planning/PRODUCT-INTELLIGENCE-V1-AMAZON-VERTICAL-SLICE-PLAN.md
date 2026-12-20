# PORTFOLIO PRODUCT INTELLIGENCE — AMAZON-FIRST V1 IMPLEMENTATION PLAN

> Status: PLANNING ONLY — not implemented, not committed.
> Authority: docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md, docs/standards/PORTFOLIO-TERMINAL-UX-STANDARD.md, docs/standards/PORTFOLIO-ECOSYSTEM-ARCHITECTURE-STANDARD.md (all canonical, read in full/targeted before writing this).

## Executive Product Slice

A single Amazon URL or ASIN, submitted through the `pi` interactive terminal or Telegram, is acquired via the already-working Apify `junglee/Amazon-crawler` actor, preserved as raw evidence, normalized into a small SQLite domain model (Listing/Snapshot/Evidence/Review), analyzed first deterministically (price, rating distribution, snapshot deltas, completeness) and then — only where code can't do it — by a local/free-first LLM pass that extracts customer-review themes and synthesizes a small set of evidence-backed Findings and up to 3 ranked Recommendations, all inspectable down to the original review text, surfaced through the same core in both the `pi` TUI and Telegram, with no paid API required and the existing web dashboard and n8n/Gotenberg report pipeline left untouched.

## Existing Assets We Reuse

| Component | Current state | Disposition |
|---|---|---|
| Apify `junglee/Amazon-crawler` actor wiring (`Run Amazon Actor` node, credentialed "Apify account") | Working, already returns title/brand/asin/price/inStock/stars/reviewsCount/starsBreakdown/aiReviewsSummary/features | **REUSE** as V1 acquisition path |
| `Extract Request` node in `Telegram_Product_Report.json` — deterministic URL/ASIN/command detection | Working, no LLM router | **REUSE** as-is (already satisfies "no LLM intent parser required") |
| Telegram routing (`/start`, `/help`, welcome/invalid/processing messages, PDF delivery) | Working | **REUSE**, repoint the analysis step at the new PI Core |
| `Review Intelligence Engine` prompt (theme extraction: positive/negative themes, pain points, love points, purchase drivers, improvement signals, listing keywords, data_limitations) | Working, OpenAI-backed, good schema | **ADAPT** — schema is a solid basis for the V1 review-theme-extraction task; re-point at local/free provider by default |
| `Build HTML Report` + Gotenberg PDF pipeline | Working | **REUSE** for report output; feed it Findings/Recommendations instead of the current flat AI blob |
| `docker-compose.yml` (n8n + Gotenberg) | Working, Example Stack is deploy target | **REUSE** for dev environment |
| `apps/web` dashboard (PdfDownloadLink, RecentReports, ReportResultCard) | Working, frozen | **PRESERVE, no new work** |

## Existing Assets We Defer / Retire-as-Default

| Component | Why |
|---|---|
| OpenAI (`babazula`/`babazula1` lmChatOpenAi nodes) as the *default* provider | Conflicts with local/free-first; kept as an explicitly opt-in paid provider behind the router, not removed |
| `Strategy Consultant` agent (second LLM pass over the first LLM's output) | Appears structurally disconnected from the main flow already (isolated node position); redundant/expensive second pass — revisit only if evidence shows the single-pass theme-extraction + template-driven recommendation isn't sufficient |
| The "score/executive_summary/strengths/weaknesses/..." half of the current prompt | The 0–100 score-first framing conflicts with "don't lead with one magic score" — decomposed into Findings + Recommendations instead |
| Official Amazon Product Advertising API | Not evaluated — typically gated behind an active Associates account with qualifying sales; flagged as unverified, not chosen |

## Amazon V1 Evidence Taxonomy

| Field | Class | Source (as observed in current workflow) | Notes |
|---|---|---|---|
| ASIN | REQUIRED | Apify actor output | |
| canonical_url | REQUIRED | derived from input `amazon_url` | |
| title | REQUIRED | Apify actor output | |
| price.value / price.currency | REQUIRED | Apify actor output | |
| rating (stars) | REQUIRED | Apify actor output | |
| review_count | REQUIRED | Apify actor output | |
| brand | VALUABLE | Apify actor output | |
| availability (inStock) | VALUABLE | Apify actor output | |
| rating distribution (starsBreakdown) | VALUABLE | Apify actor output | |
| features / bullet points | VALUABLE | Apify actor output | |
| individual reviews (rating, text, date, verified purchase) | VALUABLE | **RESOLVED in PKG-02: `SUMMARY_ONLY`.** No structured per-review fields found in either the repo's own working code or the actor's public documentation — see `core/src/connectors/amazon/README.md` for the full evidence trail and one noted discrepancy between those two sources. Only `aiReviewsSummary` (provider-derived) is available. | Normalized as `provider_review_summary` evidence, never as `Review` rows. A live test run (~$0.003, requires the maintainer's Apify credential + cost approval) would fully resolve the remaining discrepancy — proposed for PKG-03, not done here. |
| images | VALUABLE | not referenced in current code | needs live verification |
| category | VALUABLE | not referenced in current code | needs live verification |
| best-seller / category rank | VALUABLE | not referenced in current code | needs live verification |
| variants / variation dimensions | VALUABLE | not referenced in current code | needs live verification |
| seller / buy-box signals | VALUABLE | not referenced | likely UNAVAILABLE from this actor — verify |
| Q&A | OPTIONAL | not referenced | likely UNAVAILABLE — verify |
| sponsored status | OPTIONAL | not referenced | UNKNOWN |
| manufacturer / first-available date | OPTIONAL | not referenced | UNKNOWN |
| dimensions/material/color | OPTIONAL | not referenced | UNKNOWN |
| reviewer identity | SENSITIVE, if present | not referenced | **must be verified and treated as PII if present — see Secrets section** |

Missing/unavailable fields are stored as `UNKNOWN`, never `0` or a fabricated default.

## Minimal Domain Model

```
Tenant 1──N Store 1──N ChannelAccount 1──N Listing N──1 CanonicalProduct
                                              │
                                              ├──N Snapshot
                                              ├──N Evidence
                                              ├──N Review
                                              └──N Finding N──N Recommendation (via finding_refs)
Listing 1──N SyncRun
```

V1 entities: Tenant, Store, ChannelAccount, CanonicalProduct, Listing, Snapshot, Evidence, Review, Finding, Recommendation, SyncRun.
Deferred (per domain spec, not forgotten): Decision, Action/Experiment, Outcome, Learning, Competitor, product_listing_map (only needed once a canonical product has >1 listing, which V1's "first import = new canonical product" rule doesn't yet produce).

## SQLite V1 Schema

```sql
tenants(id PK, name, created_at)
stores(id PK, tenant_id FK→tenants, name, created_at)
channel_accounts(id PK, store_id FK→stores, platform, marketplace, created_at)
  INDEX (store_id, platform)
canonical_products(id PK, tenant_id FK→tenants, name, created_at)
listings(id PK, channel_account_id FK→channel_accounts, canonical_product_id FK→canonical_products,
         platform_listing_id [ASIN], canonical_url, title, brand, first_captured_at, last_captured_at)
  UNIQUE (channel_account_id, platform_listing_id); INDEX (canonical_product_id)
snapshots(id PK, listing_id FK→listings, captured_at, price_value, price_currency, rating,
          review_count, availability, rank, raw_json)
  INDEX (listing_id, captured_at)
evidence(id PK, listing_id FK→listings, snapshot_id FK→snapshots NULL, evidence_type, source_type,
         source_method, source_reference, captured_at, raw_value, normalized_value, sensitivity, confidence)
  INDEX (listing_id, evidence_type)
reviews(id PK, listing_id FK→listings, marketplace_review_id, rating, title, body, review_date,
        verified_purchase, variant, helpful_votes, captured_at, source)
  UNIQUE (listing_id, marketplace_review_id)
findings(id PK, canonical_product_id FK, listing_id FK NULL, scope, claim, finding_type,
         importance, confidence, evidence_refs_json, method, created_at)
  INDEX (canonical_product_id, finding_type)
recommendations(id PK, recommended_action, reason, priority, confidence, expected_impact,
                 measurement_suggestion, status, finding_refs_json, created_at)
sync_runs(id PK, listing_id FK→listings, started_at, completed_at, status, source,
          evidence_count, review_count, provider, error)
  INDEX (listing_id, started_at)
```

10 tables (reduced from the spec's ~16 by deferring `product_listing_map`, `competitors`, `decisions`, `outcomes` until real multi-listing/learning-loop evidence exists). `recommendations.finding_refs_json` is a plain JSON array rather than a join table — boring, sufficient for one-tenant V1, trivially normalizable later.

## Marketplace Connector Contract

```
MarketplaceConnector
  identify_store() / list_listings() / get_listing() / get_reviews()
  get_price() / get_metrics() / get_variants() / capture_snapshot()
  normalize() / capabilities()

AmazonConnector implements MarketplaceConnector, backed by the Apify actor
  Input:  amazon_url | asin  (+ optional marketplace/country hint, max_reviews)
  Output: RawAmazonSnapshot (verbatim Apify JSON, preserved) → NormalizedListing
          (mapped into Listing/Snapshot/Evidence/Review rows)
  capabilities(): listings=YES, reviews=YES, pricing=YES, rank/variants=UNKNOWN (verify),
                  analytics=NO
  Errors: invalid URL, unresolvable ASIN, actor run failure, zero results, partial data
  Normalization tags every row: source_type=third_party_provider, source_method=apify,
    source_reference=<actor run/dataset id>. Apify's own `aiReviewsSummary` is stored as a
    distinctly-tagged Evidence row (it is itself third-party-AI-derived, not raw fact) —
    never conflated with PI's own Findings.
```

## Amazon Acquisition Recommendation

**Recommended: keep the existing Apify `junglee/Amazon-crawler` actor as the V1 acquisition path.**

- **Why:** already integrated, already credentialed, already returns listing + review-adjacent + feature data — zero new integration cost.
- **Coverage:** title/brand/price/rating/reviews/features confirmed directly from the current workflow code. Images/category/variants/rank are plausible for this actor class but **not confirmed from code** — verify with one live test run before PKG-02 locks the field mapping.
- **Cost — resolved in PKG-02:** the actor's public Apify Store listing documents pay-per-event pricing at **$3.00 / 1,000 results** (not free). This account's specific plan/remaining quota was still not checked (no credential access — see connector README) and should be confirmed with the maintainer before any run beyond a single low-cost test.
- **Risk:** general Amazon ToS/scraping risk applies to any public-page-derived data regardless of provider; using an established third-party actor shifts *operational* scraping mechanics to that provider but does not eliminate this consideration — flagged as known-but-unresolved, not silently assumed safe.
- **Fallback:** development/testing never depends on a live Apify call — see Fixtures.
- **Explicitly deferred, not chosen:** official Amazon Product Advertising API (Associates-program-gated, unverified eligibility).

## Deterministic Intelligence V1

Price normalization · discount calc (if list_price present, else UNKNOWN) · rating distribution from `starsBreakdown` · review-count / velocity (requires ≥2 snapshots; first run degrades to "insufficient history", not an error) · review recency distribution · snapshot-to-snapshot deltas (price/rating/review_count) · field completeness / missing-field report · title length / bullet count · basic keyword frequency (word-count, distinct from LLM theme extraction) · duplicate-review detection by `marketplace_review_id`.

## Qualitative AI V1

**Task 1 — Review theme extraction** (adapted from the existing `Review Intelligence Engine` schema): positive/negative themes, pain points, love points, purchase drivers, improvement signals, listing keywords, data limitations. Input: raw review text + ratings only — not the whole flattened prompt blob currently mixed with brand_context.

**Task 2 — Recommendation synthesis**: takes *Findings* (not raw reviews) + product metadata, produces ranked candidate Recommendations with reason/evidence_refs/priority. Replaces the old score-first report agent; a score becomes an optional derived rollup, never the primary interface.

**Explicitly not V1 AI tasks:** competitor/positioning interpretation (no competitor data collected yet), full report copywriting (template-driven from structured Findings/Recommendations instead of LLM prose).

## Local/Free Provider Routing

```
IntelligenceProvider.run(task, evidence)
  DeterministicProvider (code)  → always tried first when applicable
  LocalProvider (Ubuntu Researchhub LLM, optional)
  FreeProvider (e.g. a free-tier model — current commercial terms NOT verified, don't assume limits)
  PaidProvider (OpenAI, already wired) → opt-in only, paid_provider_enabled=false by default
  → if none available: return deterministic-only result + "AI analysis unavailable" flag,
    never a silent fabrication or a hard pipeline failure
```
All V1 Amazon evidence (title/price/rating/reviews) is PUBLIC-classified — safe for free/local providers. The BUSINESS_INTERNAL/PII/SECRET gate mostly starts mattering once tenant-internal cost/margin data enters later.

## `pi` Interactive Experience

Opens to a menu: Analyze Amazon product / Products / Recent analyses / Findings / Recommendations / Connections / Status. Selecting "Analyze Amazon product" prompts for a URL/ASIN, shows real (not faked) pipeline progress — product identified → listing captured → reviews collected → evidence normalized → themes → recommendations — then a result screen: product header, top Findings, top 3 actions, with drill-down into evidence/reviews, a report-generation option, and an "Ask PI" entry point for later conversational use. Illustrative per the Terminal UX Standard, not a literal spec to hardcode.

## Machine Interface

```
pi inspect amazon <asin-or-url> --json      → raw + normalized listing
pi analyze product <listing-id> --json      → runs pipeline, returns findings + recommendations
pi findings <listing-id> --json
pi recommendations <listing-id> --json
pi status --json                            → sync_runs summary
```
TUI and machine commands call the same core functions — no duplicated logic.

## Telegram V1

Reuse the existing Telegram Trigger → `Extract Request` (deterministic URL/ASIN/command detection, unchanged) → route the analysis step to the new PI Core instead of the old monolithic n8n AI nodes → reuse existing processing-message and PDF-delivery nodes. Add thin `/status` and `/recent` wrappers over the same machine interface. Full natural-language Q&A stays deferred per the domain spec's own phasing.

## Failure / Degraded Modes

Invalid URL / unknown ASIN / product unavailable / provider failure / partial page data / zero reviews / AI unavailable / SQLite error / Telegram unavailable — in every case, partial evidence produces a partial-but-honest result (with explicit `UNKNOWN`/"AI analysis unavailable" markers), never a fabricated complete analysis.

## Fixtures & Evaluation

One raw Apify actor-response JSON, captured from a real run, becomes the first offline fixture — normalization and deterministic logic are developed and unit-tested against it with zero network calls. Expanded to 3–5 products (high rating/high reviews, low rating, mixed reviews, premium-priced, sparse-data) once the pipeline works end-to-end on the first fixture. Integration test: full pipeline against a fixture, no network. Manual evaluation: the maintainer applies the six-question rubric (true? sufficient evidence? actionable? generic? would a business owner care? did PI miss the main issue?) per product during PKG-08.

## Secrets / Security

Apify key, any paid-provider key, Telegram bot token: environment variables / n8n credential store only — never in code, fixtures, or SQLite. SQLite itself holds only PUBLIC marketplace data plus the maintainer's own Findings/Recommendations (BUSINESS_INTERNAL at most) — no PII/SECRET expected in V1 scope. **Open question:** whether the Apify actor's raw dataset includes reviewer identity fields was not confirmed from the current code; if it does, those fields must be classified PII and excluded/redacted by default (see Decisions below).

## Implementation Packages

**PKG-01 — Domain + SQLite skeleton**
Goal: the 10-table schema exists and is round-trip tested.
Scope: schema.sql/migrations, a minimal query layer.
Acceptance: insert/read round-trip test passes for every entity.
Depends on: nothing. Non-goals: no connector, no AI.

**PKG-02 — Amazon fixtures + connector contract**
Goal: one real Apify run captured as an offline fixture; `AmazonConnector` interface + normalization mapping defined against it.
Acceptance: fixture normalizes into correct Listing/Snapshot/Evidence/Review rows via unit test, no live network call required to pass.
Depends on: PKG-01. Non-goals: no live Apify call required.

**PKG-03 — Amazon acquisition (live)**
Goal: wire the connector to the real Apify actor; handle errors/partial data/UNKNOWN fields.
Acceptance: one real `amazon_url` produces a persisted snapshot + evidence + reviews.
Depends on: PKG-02. Non-goals: no analysis yet.

**PKG-04 — Deterministic intelligence**
Goal: implement the deterministic calculations against stored data; produce Finding rows for at least data-quality/pricing/customer-strength types achievable without AI.
Acceptance: given 2 fixture snapshots, correct deltas/Findings are produced and unit-tested.
Depends on: PKG-03.

**PKG-05 — Free/local qualitative intelligence**
Goal: provider router + theme-extraction task (adapted from existing prompt) → Findings; recommendation-synthesis task → Recommendations. Default provider local/free; paid disabled.
Acceptance: fixture reviews produce themes/findings/recommendations end-to-end offline (real free-provider call optional/mockable for this package).
Depends on: PKG-04.

**PKG-06 — `pi` interactive terminal**
Goal: TUI flow calling the same core functions as the machine interface; implement `--json` commands.
Acceptance: `pi` opens, a fixture-backed analysis run completes, evidence drill-down works, `pi analyze product <id> --json` returns equivalent data to the TUI.
Depends on: PKG-05.

**PKG-07 — Telegram adapter**
Goal: repoint the existing Telegram workflow's analysis step at the new PI Core; keep existing routing/PDF-delivery nodes.
Acceptance: a real Amazon URL sent via Telegram produces the same Finding/Recommendation-driven PDF as the CLI path, from one shared core.
Depends on: PKG-06.

**PKG-08 — End-to-end validation**
Goal: run the 3–5 product evaluation set through the full live pipeline (CLI + Telegram); apply the maintainer's manual rubric; fix obvious intelligence failures only.
Acceptance: the Definition of Done checklist below passes for all evaluated products.
Depends on: PKG-07.

## Definition of Done

1. User opens `pi`. 2. Selects Amazon product analysis. 3. Provides URL/ASIN. 4. PI acquires real or fixture-backed Amazon data. 5. Raw evidence is preserved. 6. Data normalizes into the generic PI model. 7. SQLite stores product/listing/snapshot/evidence. 8. Deterministic analysis runs. 9. Qualitative analysis runs or degrades gracefully. 10. Findings reference evidence. 11. Recommendations reference findings/evidence. 12. User can drill into evidence in the terminal. 13. The same core result is available machine-readable. 14. Telegram can invoke/read the same analysis path. 15. No paid API is required. 16. Web is untouched. 17. Core works without Researchhub/assistantapp/Example Stack.

## Explicitly Deferred

Other marketplaces (Etsy/Trendyol/Hepsiburada/Shopier) · full store-level intelligence · cross-marketplace canonical-product matching automation · new web development · paid AI as default · complex multi-tenancy/billing · a new shared ecosystem repo/framework · Decision/Outcome/Learning persistence beyond a simple `status` field · the `Strategy Consultant` second-pass agent · the official Amazon Product Advertising API path.

## Decisions That Need the maintainer Later

1. **Apify cost/plan** — current free-tier limits and this account's plan need checking before scaling past manual dev testing (cost-adjacent, don't default).
2. **Reviewer PII** — if the Apify dataset includes reviewer identity fields, decide exclude-entirely vs. retain-but-redact (PII-sensitive, don't default).

Everything else in this plan uses the simple/local/reversible/cheap/testable/extensible default per the maintainer's stated preference to refine through use rather than pre-decide every detail.

## Recommended First Implementation Package

**PKG-01 — Domain + SQLite skeleton.** Smallest, foundational, zero external dependency, unblocks every later package. **Not started.**
