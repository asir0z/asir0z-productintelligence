# Evidence Expansion Roadmap

## 1. CURRENT EVIDENCE INVENTORY

| EVIDENCE_KEY | SOURCE | GRAIN | TEMPORALITY | SUBJECT_SCOPE | CURRENT_METRICS | CURRENT_ANALYTICS | CURRENT_DECISIONS | PROVENANCE_AVAILABLE | CACHEABLE |
|---|---|---|---|---|---|---|---|---|---|
| `listing_title` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `brand` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `price` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `price_observation`, `discount_relation`, `price_list_price_coherence` | DESCRIPTIVE, DIAGNOSTIC | Opportunity / Weakness | Yes | Yes |
| `list_price` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `discount_relation`, `price_list_price_coherence` | DESCRIPTIVE | Contextual | Yes | Yes |
| `rating` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `rating_quality`, `rating_review_consistency` | DESCRIPTIVE, DIAGNOSTIC | Opportunity / Weakness | Yes | Yes |
| `review_count` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `review_volume`, `rating_review_consistency` | DESCRIPTIVE | Contextual | Yes | Yes |
| `rating_distribution`| `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject & Competitors | `customer_satisfaction`, `rating_polarization`, `distribution_count_coverage` | DESCRIPTIVE, DIAGNOSTIC | Opportunity / Weakness | Yes | Yes |
| `answered_questions` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `answered_question_count` | DESCRIPTIVE | Contextual | Yes | Yes |
| `availability` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `features` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `category_rank` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `category` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `variants` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `seller` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `seller_availability` | DESCRIPTIVE | Contextual | Yes | Yes |
| `images` | `amazon-source` | `PRODUCT_SNAPSHOT` | Point-in-time | Subject | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `provider_review_summary` | `amazon-source` | `AGGREGATED_REVIEW_SUMMARY` | Point-in-time | Subject & Competitors | `data_completeness` | DESCRIPTIVE | Contextual | Yes | Yes |
| `customer_review_theme` | `amazon-source` | `AGGREGATED_REVIEW_SUMMARY` | Point-in-time | Subject | `customer_theme_coverage` | DIAGNOSTIC | Opportunity / Weakness | Yes | Yes |

## 2. OBSERVATION GRAIN AUDIT

**CURRENT_FINEST_GRAIN:** `PRODUCT_SNAPSHOT` (with nested `AGGREGATED_REVIEW_SUMMARY`). We do NOT possess individual reviews, customer sessions, or transactions.
**CURRENT_TEMPORAL_GRAIN:** Point-in-time snapshots dictated by the API acquisition schedule (typically ad-hoc or daily).
**STABLE_ENTITY_IDS_AVAILABLE:** Product External IDs (e.g., ASIN).

## 3. CURRENT BUSINESS QUESTIONS

| Question | Status |
|---|---|
| What is the current product price? | SUPPORTED |
| How is the rating changing over time? | SUPPORTED |
| What recurring customer themes exist? | SUPPORTED |
| Where does the product trail a competitor? | SUPPORTED |
| What evidence-backed weaknesses exist? | SUPPORTED |
| What should be monitored next? | SUPPORTED |
| What is the conversion rate impact of a price change? | UNSUPPORTED |
| Are return rates increasing for damaged packaging? | UNSUPPORTED |
| What is the customer acquisition cost (CAC)? | UNSUPPORTED |

## 4. ANALYTICS BLOCKER MATRIX

| ANALYTIC_STAGE | CURRENT_STATUS | AVAILABLE_INPUTS | MISSING_INPUTS | BLOCKING_EVIDENCE | WHAT_WOULD_UNLOCK_IT |
|---|---|---|---|---|---|
| DESCRIPTIVE | SUPPORTED | Price, Rating, Review Vol | Revenue, Units Sold | First-party transaction data | Seller operational API integration |
| DIAGNOSTIC | PARTIAL | Competitor gaps, VOC themes | Return rates, Traffic drops | Order/Traffic data | Seller operational / Storefront analytics |
| SEGMENTATION | PARTIAL | Temporal product snapshots | Demographic, Lifestyle, Verified Purchase | Individual customer data | Storefront / CRM integration |
| COHORT | UNSUPPORTED | None | Stable customer IDs, event timestamps | Transaction/session history | Customer event data / CRM |
| PREDICTIVE | PARTIAL | Historical snapshots | Regular cadence, conversion metrics | Deep historical series | Seller operational data or accumulating history |
| CAUSAL | UNSUPPORTED | Observational snapshots | Assignment method, pre/post timing, control | Experiment instrumentation | Experimentation platform data |
| DECISION | PARTIAL | Observational synthesis | Commercial impact quantification | Revenue, return, and conversion rates | Seller operational data |

## 5. METRIC GAP MATRIX

| METRIC | CURRENTLY_AVAILABLE | REQUIRED_RAW_EVIDENCE | REQUIRED_GRAIN | BUSINESS_VALUE | ANALYTICS_UNLOCKED | DECISIONS_UNLOCKED |
|---|---|---|---|---|---|---|
| `conversion` | No | Sessions & Orders | `SESSION` / `PRODUCT` | HIGH | DIAGNOSTIC, PREDICTIVE | Price elasticity, Listing optimization |
| `revenue` | No | Orders & Pricing | `ORDER` / `PRODUCT` | HIGH | DIAGNOSTIC, CAUSAL | ROI of marketing, True commercial impact |
| `units_sold` | No | Orders | `ORDER` / `PRODUCT` | HIGH | PREDICTIVE, FORECASTING | Inventory forecasting, Demand analysis |
| `return_rate` | No | Orders & Returns | `ORDER` / `PRODUCT` | HIGH | DIAGNOSTIC | Defect isolation, Quality control |
| `traffic` | No | Sessions | `SESSION` | MEDIUM | DIAGNOSTIC | Funnel analysis |

## 6. DECISION GAP TRACE

Based on `v5_decision.json` golden fixtures:

1. **Packaging Complaint Theme**
   - *Evidence:* Customer theme "packaging" (Multiple customers reported the box arriving damaged).
   - *Knowledge Gap:* "Return/damage-rate or operational incidence evidence is unavailable; the complaint theme is supported but its true commercial scale is unknown."
   - *Next Best Information:* Acquire operational return/damage-rate metrics.
   - *Status:* PARTIAL.

2. **Handmade Look Praise Theme**
   - *Evidence:* Customer theme "handmade look".
   - *Knowledge Gap:* "Conversion, engagement, and preference-lift evidence are unavailable; the positive theme exists but its actual impact on buyer behavior is unproven."
   - *Next Best Information:* Acquire conversion or engagement metrics.
   - *Status:* PARTIAL.

## 7. FORECASTING DATA REQUIREMENTS

**MORE HISTORY OF EXISTING EVIDENCE:** 
Metrics like `price_observation`, `rating_quality`, and `review_volume` currently lack deep, regular historical series to produce reliable statistical forecasts in most environments. Simply accumulating existing snapshots on a regular cadence solves this.

**NEW EVIDENCE TYPE REQUIRED:** 
Forecasting true demand (`units_sold`, `revenue`) is impossible with the current public marketplace data. It requires first-party transactional data.

## 8. SEGMENTATION / COHORT REQUIREMENTS

**Segmentation Limits:** We can segment by `TEMPORAL_PRODUCT_SNAPSHOT`. We cannot segment by demographic, geography, or verified purchase because we only have aggregated public data.
**Cohort Blockers:** True cohort analysis requires repeated longitudinal observations of the *same* experimental unit (e.g., stable customer identifier), which is entirely missing from the observational `PRODUCT_SNAPSHOT` grain.

## 9. CAUSAL / EXPERIMENT REQUIREMENTS

**Causal Blockers:** Current data is strictly observational. We lack `assignment_method`, `treatment_assignment`, and pre/post boundaries. Public marketplace scraping cannot manufacture randomized control trials. Genuine causal analytics requires experiment instrumentation (e.g., A/B test metadata).

## 10. DATA SOURCE FAMILIES

A. **SELLER / MERCHANT OPERATIONAL DATA:** First-party data (Revenue, Orders, Returns).
B. **WEB / STOREFRONT ANALYTICS:** First-party traffic data (Sessions, Conversion).
C. **EXPERIMENTATION DATA:** First-party A/B testing data (Treatment, Control).
D. **DEEP HISTORICAL MARKET DATA:** Accumulation of existing observational data over time.

## 11. SOURCE CAPABILITY MATRIX

| SOURCE_FAMILY | RAW_EVIDENCE_UNLOCKED | METRICS_UNLOCKED | ANALYTICS_UNLOCKED | DECISIONS_IMPROVED | VERIFICATION_IMPROVED | CAUSAL_VALUE | COHORT_VALUE | FORECAST_VALUE |
|---|---|---|---|---|---|---|---|---|
| Seller Operational Data | Orders, Returns, Inventory | Revenue, Units Sold, Return Rate | DIAGNOSTIC, PREDICTIVE | Quantifies commercial impact | High | Low | Low | High |
| Storefront Analytics | Sessions, Clicks | Traffic, Conversion Rate | DIAGNOSTIC | Validates listing changes | High | Low | Low | Medium |
| Experimentation Data | Treatments, Assignments | Lift, Significance | CAUSAL | Enables true causal inference | High | High | Low | Low |

## 12. PRIORITIZATION MODEL

1. **SELLER OPERATIONAL DATA** 
   - *DECISION_VALUE:* HIGH
   - *ANALYTICS_UNLOCK:* HIGH
   - *VERIFICATION_VALUE:* HIGH
   - *DATA_GRAIN_IMPROVEMENT:* HIGH (`ORDER` grain)
   - *INTEGRATION_COMPLEXITY:* MEDIUM

2. **DEEP HISTORICAL MARKET DATA** (Accumulate existing)
   - *DECISION_VALUE:* MEDIUM
   - *ANALYTICS_UNLOCK:* MEDIUM
   - *VERIFICATION_VALUE:* MEDIUM
   - *DATA_GRAIN_IMPROVEMENT:* LOW
   - *INTEGRATION_COMPLEXITY:* LOW

## 13. PUBLIC VS FIRST-PARTY DATA

**PUBLIC / EXTERNAL OBSERVATIONAL DATA:** Provides competitive benchmarking, sentiment direction, and pricing context.
**FIRST-PARTY BUSINESS DATA:** Essential for quantifying commercial impact, causal tracking, and true cohort retention. Limitations in commercial scaling and conversion tracking *cannot* be solved by scraping more public data.

## 14. AMAZON-SPECIFIC VS GENERIC

**AMAZON_SPECIFIC:** Amazon normalizer, ASIN parsing, and specific Apify actor outputs.
**MARKETPLACE_GENERIC:** Evidence schema, Metric definitions, Analytics orchestrator, and Report models.
We must maintain the generic boundary when introducing new sources.

## 15. DATA OWNERSHIP / PROVIDER OWNERSHIP

**Integration Boundary:** Future adapters should map their proprietary payloads into the canonical `Evidence` rows, preserving `source_type` and `source_reference`. The `core/src/persistence/repository.js` and `analytics-orchestrator.js` must remain provider-agnostic.

## 16. PROVENANCE REQUIREMENTS

Minimum required for new sources:
- `source_type`
- `source_reference` (ID mapping back to raw payload)
- `captured_at`
- `evidence_type`
- Stable entity identity mapping (e.g., mapping a Seller Central SKU to a Canonical Product ID)

## 17. FRESHNESS / COST MODEL

- **Seller Operational Data:** Highly cacheable. Daily rollups are usually sufficient. Low refresh cost if using first-party APIs.
- **Storefront Analytics:** Highly cacheable.
- **Marketplace Public Data:** Moderate cost (Apify runs). Use strict `REUSE` for historical analysis; `REFRESH` only when explicitly driving a new competitive decision.

## 18. EVIDENCE EXPANSION ROADMAP

**PRIORITY 1: Seller Operational Data (First-Party Orders & Returns)**
- *WHY:* The biggest gap in current Decision Intelligence is the inability to quantify the commercial impact of public sentiment (e.g., "Does this packaging complaint actually drive a high return rate?").
- *UNLOCKS:* Revenue, Units Sold, Return Rate. Diagnostic quantification.
- *DOES NOT UNLOCK:* True causal A/B testing.
- *REQUIRED GRAIN:* `ORDER` / `PRODUCT` aggregation.
- *INTEGRATION BOUNDARY:* A new normalizer mapping seller API outputs to standard metrics.

**PRIORITY 2: Accumulate Deeper History (Public Observational Data)**
- *WHY:* Forecasting requires cadence and depth.
- *UNLOCKS:* Predictive pricing and rating trajectories.

**PRIORITY 3: Storefront Analytics**
- *WHY:* Funnel optimization.
- *UNLOCKS:* Traffic, Conversion Rate.

## 19. IDENTIFY NEXT IMPLEMENTATION

**RECOMMENDATION:** Add seller operational data.
**WHY THIS FIRST:** It directly targets the `PARTIAL` decision sufficiency explicitly cited in the golden fixtures. It bridges the gap between external sentiment and internal commercial reality, upgrading descriptive/diagnostic insights into quantified business priorities.
**WHAT REMAINS UNKNOWN:** True causal inference (which requires active experiment instrumentation) and longitudinal user cohorts (which requires stable CRM identities).

## 20. SELLER INGESTION STRATEGY & DECISION

**Evaluation of Candidate Ingestion Paths for Operational Data:**

| SOURCE | TIME_TO_FIRST_REAL_EVIDENCE | AUTH_COMPLEXITY | IMPLEMENTATION_COMPLEXITY | IDENTITY_COMPLEXITY | HISTORICAL_BACKFILL | RETURN_RATE_SUPPORT | GROSS_REVENUE_SUPPORT | AUTOMATION | TESTABILITY | PRIVACY_RISK | VENDOR_LOCK_IN | PROVENANCE | FIT_WITH_CURRENT_CONTRACT |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AMAZON_SP_API | Slow | HIGH | HIGH | LOW (ASIN) | LOW (API limits) | YES | YES | HIGH | LOW | MEDIUM | HIGH | HIGH | YES |
| SHOPIFY_CONNECTOR | Medium | MEDIUM | MEDIUM | HIGH (Mapping req) | HIGH | YES | YES | HIGH | MEDIUM | HIGH | HIGH | HIGH | YES |
| LOCAL_OPERATIONAL_IMPORT | Fast | NONE | LOW | LOW (Direct mapping) | HIGH (User controlled) | YES | YES | LOW | HIGH | NONE | NONE | HIGH | YES |

**SELECTED_NEXT_CONNECTOR:** `LOCAL_OPERATIONAL_IMPORT`

**SELECTION_REASON:** 
The primary goal of the current Lagrange stage is to prove the operational evidence pipeline with real seller data, preserve provider independence, unlock existing PARTIAL decisions, and support historical backfill. `LOCAL_OPERATIONAL_IMPORT` provides the lowest epistemic ambiguity, highest testability, zero authentication/privacy burden, and allows massive historical backfill without API rate limits or onboarding friction. It avoids irreversible architecture commitment to a specific vendor (Amazon/Shopify) before the canonical evidence contract is proven in production.

**OPERATIONAL_CONTRACT_REQUIREMENTS:**
- **SUPPORTED_OPERATIONAL_GRAIN:** `PRODUCT_PERIOD`
- **REQUIRED_FIELDS:** `periodStart`, `periodEnd`
- **OPTIONAL_FIELDS:** `unitsSold`, `returnUnits`, `grossRevenue`
- **CURRENCY_REQUIREMENTS:** Explicit `{ amount, currency }` for revenue; cross-currency aggregation strictly rejected.
- **TIME_REQUIREMENTS:** `periodStart` must strictly precede `periodEnd`. Non-overlapping deterministic periods.
- **PRODUCT_IDENTITY_REQUIREMENTS:** Requires mapping an external product identifier (e.g., ASIN, SKU) to the canonical listing identity.
- **PROVENANCE_REQUIREMENTS:** Must provide source type, source reference, and import time.

**CONNECTOR_BOUNDARY:**
- **Connector MAY own:** Source file parsing (CSV/JSON), source field mapping, identity mapping lookup, basic source validation, normalization, and provenance metadata generation.
- **Connector MUST NOT own:** Metric calculations, return-rate formulas, diagnostic evaluation, forecasting, decision synthesis, causal claims, or credentials management.

**IDENTITY_MAPPING_FINDINGS:**
Seller sources expose merchant SKU, variant ID, or ASIN. The local import must require a provided product identity column (e.g., `externalProductId`) that maps directly to the Lagrange Listing ID or canonical identity, without building a full graph mapping.

**RETURN_SEMANTICS_FINDINGS:**
`RETURN != REFUND`. Monetary refunds must not be normalized as returned units. The source must explicitly provide units returned to calculate `return_rate`.

**REVENUE_SEMANTICS_FINDINGS:**
`gross_revenue` requires explicit mapping semantics. Net sales, taxes, fees, and discounts must not be silently merged.

**TIME_WINDOW_FINDINGS:**
Aggregation across bounded periods is supported natively by the analyzer. Overlapping source reports should not be blindly merged if their periods conflict.

**PII_REQUIRED_FOR_CURRENT_CONTRACT:** NO.

**REQUIRED_IDEMPOTENCY_MODEL:**
Idempotency must be based on a composite key: `source` + `external product identity` + `periodStart` + `periodEnd`.

**RECOMMENDED_ERROR_CODES:**
- `INVALID_SOURCE_DATA`
- `UNMAPPED_PRODUCT_IDENTITY`
- `CURRENCY_MISMATCH`
- `OVERLAPPING_PERIOD`
- `MISSING_REQUIRED_FIELD`
- `DUPLICATE_OBSERVATION`

**PHASE_4_STEP_4_SCOPE:**
Develop the `LOCAL_OPERATIONAL_IMPORT` capability handling JSON/CSV formats. The implementation should include parsing the local file, mapping fields to the `OperationalSalesObservation` contract, asserting idempotency based on period bounds, creating the `operational_sales` evidence rows in the existing database, and reporting execution telemetry with zero API/provider acquisition cost.
