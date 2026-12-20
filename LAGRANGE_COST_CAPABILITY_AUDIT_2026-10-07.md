# Lagrange Cost & Capability Architecture Audit
**Date**: 2026-10-07
**Phase**: 1 (Cost & Capability Architecture Audit)

## 1. Actual Execution Graph
The core V5 pipeline is orchestrated by `core/src/application/decide-product.js` and `core/src/application/analyze-product.js`.

1. **Request** -> `decideAmazonProduct({ input, competitorInputs, ... })`
2. **Subject Acquisition** -> `analyzeAmazonProduct` -> `inspectAmazonProduct`. Checks local SQLite budget/freshness. If stale/missing or `allowNewRun`, calls Apify via `apify-source.js` (`/acts/{actorId}/run-sync-get-dataset-items`).
3. **Evidence Normalization/Storage** -> Persists `Listing`, `Snapshot`, `Evidence`, `Review` rows into SQLite.
4. **Metrics** -> `analyzeListingSnapshot` (pure deterministic rules).
5. **Review/VOC Analysis** -> `analyzeCustomerThemes` (extracts themes/quotes natively from Apify output, counts mentions; pure deterministic).
6. **History/Trajectory** -> Reads historical `Analysis` rows from SQLite. Computes `metricHistory`, `ratingTrajectory`, `satisfactionDrivers` (pure deterministic diffs).
7. **Competitor Acquisition** -> Loops over `competitorInputs`, calling `analyzeAmazonProduct` for each (incurring Apify cost if not cached).
8. **Comparison** -> `compareListings` processes Subject vs Competitor metrics (pure deterministic).
9. **Findings** -> Drafted in `deterministic-analyzer.js` and `voice-of-customer-analyzer.js`, persisted to `Finding` SQLite table.
10. **Decision Synthesis** -> `synthesizeDecisions` evaluates rules over Subject, Comparison, and Trajectory to produce Decision Items (pure deterministic).
11. **Priority & Sufficiency** -> Handled inline within `decision-analyzer.js`.
12. **Report Model** -> `buildReportModel` assembles the final JSON object.
13. **Rendering/Export** -> Translated to HTML by `report-export.js`.

## 2. Cost Boundary Table

| Operation | Cost Class | Details |
| :--- | :--- | :--- |
| **Apify Acquisition (Subject)** | `EXTERNAL_API_COST` | Triggers `/run-sync-get-dataset-items`. Fetches listing + reviews. Billed per product run. |
| **Apify Acquisition (Competitor)** | `EXTERNAL_API_COST` | Same as above. One run per competitor. |
| **Generative Insights** | `MODEL_LLM_COST` | Triggers `openai-intelligence-provider.js` (ChatCompletion). **NOT used in current golden path** (defaults to `null`). |
| **Metrics Calculation** | `LOCAL_DETERMINISTIC` | Negligible CPU. Operates on SQLite `Evidence`. |
| **VOC / Theme Extraction** | `LOCAL_DETERMINISTIC` | Negligible CPU. Apify provides pre-extracted themes; Lagrange just filters and counts quotes. |
| **History & Trajectory** | `LOCAL_DETERMINISTIC` | Negligible CPU. SQLite reads of previous `Analysis` rows. |
| **Comparison** | `LOCAL_DETERMINISTIC` | Negligible CPU. Matrix math over metric arrays. |
| **Decision Synthesis** | `LOCAL_DETERMINISTIC` | Negligible CPU. |
| **Persistence** | `STORAGE_IO` | Local SQLite writes/reads. |

## 3. Capability Dependency Graph

**CAPABILITY**: PRODUCT_ACQUISITION
**REQUIRED_EVIDENCE**: ASIN / URL
**REQUIRED_ANALYZERS**: None
**EXTERNAL_CALLS**: Apify API
**MODEL_CALLS**: None
**LOCAL_COMPUTE**: JSON parsing, Normalization
**DEPENDENCIES**: None
**REUSABLE_INPUTS**: Yes (recent successful runs)
**CACHEABLE_OUTPUTS**: Raw Evidence, Reviews
**MARGINAL_COST_CLASS**: EXTERNAL_API_COST
**NOTES**: The primary cost boundary in Lagrange.

**CAPABILITY**: DETERMINISTIC_METRICS
**REQUIRED_EVIDENCE**: Listing Evidence Snapshot
**REQUIRED_ANALYZERS**: `deterministic-analyzer.js`
**EXTERNAL_CALLS**: None
**MODEL_CALLS**: None
**LOCAL_COMPUTE**: Rule-based evaluation
**DEPENDENCIES**: PRODUCT_ACQUISITION
**REUSABLE_INPUTS**: Yes (Evidence rows)
**CACHEABLE_OUTPUTS**: Metrics, Findings
**MARGINAL_COST_CLASS**: LOCAL_DETERMINISTIC
**NOTES**: Effectively free once data is acquired.

**CAPABILITY**: VOICE_OF_CUSTOMER
**REQUIRED_EVIDENCE**: `customer_review_theme` evidence rows
**REQUIRED_ANALYZERS**: `voice-of-customer-analyzer.js`
**EXTERNAL_CALLS**: None (Themes provided in Apify payload)
**MODEL_CALLS**: None
**LOCAL_COMPUTE**: Filtering, Quote Counting
**DEPENDENCIES**: PRODUCT_ACQUISITION
**REUSABLE_INPUTS**: Yes
**CACHEABLE_OUTPUTS**: CustomerThemes, Coverage Metric
**MARGINAL_COST_CLASS**: LOCAL_DETERMINISTIC
**NOTES**: Does not require an LLM to run.

**CAPABILITY**: HISTORY_AND_TRAJECTORY
**REQUIRED_EVIDENCE**: Current & Historical Analysis rows
**REQUIRED_ANALYZERS**: `metric-history.js`, `rating-trajectory.js`
**EXTERNAL_CALLS**: None
**MODEL_CALLS**: None
**LOCAL_COMPUTE**: Cross-analysis diffing
**DEPENDENCIES**: DETERMINISTIC_METRICS (across multiple snapshots)
**REUSABLE_INPUTS**: Yes
**CACHEABLE_OUTPUTS**: Trajectory objects
**MARGINAL_COST_CLASS**: LOCAL_DETERMINISTIC
**NOTES**: Depends on past acquisitions.

**CAPABILITY**: COMPETITOR_COMPARISON
**REQUIRED_EVIDENCE**: Subject Metrics, Competitor Metrics
**REQUIRED_ANALYZERS**: `comparison-analyzer.js`
**EXTERNAL_CALLS**: None for comparison, but requires PRODUCT_ACQUISITION per competitor.
**MODEL_CALLS**: None
**LOCAL_COMPUTE**: Comparison matrix
**DEPENDENCIES**: DETERMINISTIC_METRICS (Subject + Competitors)
**REUSABLE_INPUTS**: Yes
**CACHEABLE_OUTPUTS**: Comparison Result
**MARGINAL_COST_CLASS**: LOCAL_DETERMINISTIC (Compute) / EXTERNAL_API_COST (Acquisition)
**NOTES**: The math is free, the competitor data is not.

**CAPABILITY**: DECISION_INTELLIGENCE
**REQUIRED_EVIDENCE**: Subject Findings, Subject Metrics, Comparison (optional), Trajectory (optional)
**REQUIRED_ANALYZERS**: `decision-analyzer.js`
**EXTERNAL_CALLS**: None
**MODEL_CALLS**: None
**LOCAL_COMPUTE**: Domain logic evaluation
**DEPENDENCIES**: DETERMINISTIC_METRICS, VOC, COMPETITOR_COMPARISON, HISTORY_AND_TRAJECTORY
**REUSABLE_INPUTS**: Yes
**CACHEABLE_OUTPUTS**: Decision Items
**MARGINAL_COST_CLASS**: LOCAL_DETERMINISTIC
**NOTES**: Core V5 feature. Fully deterministic.

## 4. Focused vs Full Execution Matrix

| Scenario | Minimum Evidence | External Calls | Reusable Input? | LLM? | Current Execution | Optimized Execution |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **A. Customer Satisfaction Good?** | Rating dist, review count | 1 (Subject) | Yes | NO | Full Analysis | Could skip Apify deep reviews if a cheaper endpoint existed. |
| **B. Customer Complaints?** | Review themes | 1 (Subject) | Yes | NO | Full Analysis | Already optimal (requires Apify review fetch). |
| **C. Compare to Competitor X?** | Subject + Competitor Metrics | 2 (Sub + Comp) | Yes | NO | Full Sub + Full Comp + Compare | Could skip Competitor VOC logic. |
| **D. What should I do?** | Metrics, Findings, Comp, Trajectory | 1 (Sub) | Yes | NO | Full Analysis | Requires deep execution for quality. |
| **E. Full Report** | All | 1+N (Sub + Comps) | Yes | NO | Full Pipeline | Already optimal. |

## 5. Cache & Reuse Analysis
- **Evidence Cache**: Raw Apify payloads are parsed into `Listing`, `Snapshot`, `Evidence`, and `Review` rows in SQLite. `sourceObservedAt` is retained for freshness checks.
- **Derived Metric Cache**: The resulting Metrics and Findings are stored in the `Analysis` and `Finding` tables.
- **Analysis Result Cache**: High-level models stored in `Report` table.
- **Reuse Flow**: `decideAmazonProduct` checks `allowNewRun`. If `false` and the subject exists, it calls `readSavedReport` and avoids all Apify costs. The same applies for competitor acquisitions. 
- **Opportunity**: CSAT, VOC, and Decisions already share the same SQLite Evidence seamlessly. Competitor evidence can be reused across different subjects without paying for new Apify runs as long as it's within the TTL (default 24h).

## 6. Symbolic Marginal Cost Model

```text
C_full_v5 = 
    C_API(subject) 
  + (N_competitors * C_API(competitor)) 
  + (C_LLM_optional) 
  + C_LOCAL_NEGLIGIBLE

C_customer_satisfaction = 
    C_API(subject) 
  + C_LOCAL_NEGLIGIBLE
```

**Cost Drivers**:
- **FIXED COST**: $0
- **PER_PRODUCT COST**: High (Apify Run).
- **PER_COMPETITOR COST**: High (Apify Run).
- **PER_PAGE / PER_REVIEW COST**: $0 (Wrapped into Apify's flat run cost in the current actor).
- **PER_MODEL_TOKEN COST**: Variable (Only if `PI_INTELLIGENCE_PROVIDER=openai` is set).
- **NEGLIGIBLE_LOCAL_COST**: 100% of the V5 Decision Intelligence pipeline.

## 7. Architectural Recommendation
**Optimize at: D. neither, because current cost structure makes it unnecessary (mostly).**

Because the Apify connector fetches the entire product snapshot (listing details, ratings, and extracted review themes) in a single API payload, and SQLite computes the analysis in <10ms, **optimizing away deterministic capabilities does not save money**. 
The expensive boundary is the ASIN acquisition. 
Therefore, if we already have the Subject ASIN, running Voice of Customer, Trajectory, and Decisions is effectively free. 

The only true optimization layer is **Evidence Acquisition Selection**: do not acquire Competitor ASINs if the user only asked about Subject VOC.

## 8. Proposed Execution Modes (Hypothesis)
1. **AUTO**: Planner deduces required ASINs. It checks SQLite; if fresh, cost is $0. If stale, it fetches only the necessary ASINs. It executes ALL deterministic capabilities on acquired ASINs because they are free.
2. **FOCUSED**: Explicitly fetches only the requested Subject ASIN, skipping Competitor ASINs to strictly bound `C_API` to `1`.
3. **FULL**: Forces fresh acquisition (`allowNewRun=true`) for the Subject and all configured Competitors, bypassing cache TTL.

## 9. BI / Business Analytics Map
**BUSINESS INTELLIGENCE**
- descriptive reporting: **YES** (HTML artifacts)
- metrics: **YES**
- dashboards/reporting: **YES**
- historical visibility: **YES** (`metric-history.js`)
- comparative visibility: **YES** (`comparison-analyzer.js`)

**BUSINESS ANALYTICS**
- descriptive analytics: **YES** (Snapshot diffs)
- diagnostic analytics: **YES** (`satisfaction-drivers.js` identifies star bucket movement). *Note: Signal/association only, not causal diagnosis.*
- predictive analytics: **NOT IMPLEMENTED**. (Trajectory is a historical vector, not a predictive model).
- prescriptive analytics: **YES** (`decision-analyzer.js` rules).

**DECISION INTELLIGENCE**
- decision classification: **YES**
- prioritization: **YES**
- sufficiency: **YES**
- knowledge gaps: **YES**
- expected outcomes: **YES**
- verification: **YES**

## 10. Risks & Next Steps
- **Risks**: Forcing `allowNewRun=true` unconditionally in a "Full" mode recursively forces competitor API runs, potentially blowing through API budgets fast.
- **Next Recommended Implementation Slice**: Implement **Cost-Aware Acquisition Selection** (letting the planner explicitly distinguish between 'fetch new' vs 'read cached' at the ASIN level).
