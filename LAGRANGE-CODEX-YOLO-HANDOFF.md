# Current checkpoint — Claude, 2026-10-03 (PI-ALLOW-01, Telegram owner-only allowlist)

Adds to PI-STALE-01 below (pi-core still `pi-core:5b6fdfc`, untouched here).

- **n8n Telegram workflow** `8fe4464db6bf59eb` is active on version
  `e0a2c830-d1d0-48c1-a3db-413a76069594` (was `086ed320-…`), commit `f1aba09`.
  The only change from the live workflow: node `Check Chat Allowlist`
  between `Extract Request` and `Route Request`. Before patching, the live
  workflow matched the repo's pre-gate version exactly. PI sub-workflow
  `cec1d4aa6a625670` unchanged.
- **Allowlist:** n8n Data Table `pi_telegram_allowlist` (string column `chat_id`)
  in the same project as the Telegram workflow, created by the owner in the n8n UI.
  It has exactly 1 row, fingerprint `sha256:0686c9f52e`: the private chat of
  verified production executions 6/10/12/14. Chat IDs are never in the repo,
  a workflow, a log or a report. Add/remove chats in the Data Tables UI.
  Rows cannot be managed with `n8n execute`, because the CLI does not load
  the data-table module.
- **Behaviour:** unlisted chats end silently at the gate (no reply, no
  sub-workflow, Core or Apify). A missing table or lookup error stops the
  execution (fail-closed; no error workflow).
- **Production acceptance (no Telegram sent):**
  - Live active version has the gate, and no outbound node (7) is reachable
    around it.
  - The only other active workflow is PI (manual/executeWorkflow triggers).
  - Read-only resolution check: the table name resolves to 1 table in the
    workflow project. The owner is allowed; the owner's ID as a negative group
    ID, the owner's ID with whitespace, a synthetic stranger and an empty ID
    are not.
  - The isolated acceptance n8n runs the same image
    (`sha256:3c07c723…`), and there the gate ran against real Data Tables:
    no table → the owner is blocked; the owner passes; strangers' request,
    /start, /help, junk and a group ID end at the gate.
- **Deploy:** import → publish → restart in one command. Telegram was down
  ~24 s (2026-10-03T08:13:30Z → 08:13:54Z). No Telegram executions since.
  **Rollback:** `~/pi-rollback-20261003T081242Z-allow01/` (ROLLBACK.md, 0600 n8n
  DB backup, workflow exports). Revert = publish `086ed320-…` and restart n8n.
- Isolated acceptance workflows `PiAcceptAllow01`/`PiAcceptAllowSet` are
  unpublished (inactive). The n8n CLI cannot delete workflows.
- Tests: Core **653/653**. Apify total still 11. Protected Mac DBs unchanged.

---

# Checkpoint — Claude, 2026-10-03 (PI-STALE-01, Telegram STALE_CAPTURE reply)

Adds to PI-FRESH-01 below (pi-core is still `pi-core:5b6fdfc`, untouched here).

- **n8n Telegram workflow** `8fe4464db6bf59eb` now active on version
  `086ed320-723d-4968-bccb-db057fd8b0b9` (was `29c85286-…`). Only the
  `Build Report Error Message` node's `jsCode` changed (commit `cd83697`). The
  import was the live export with that single field patched; before patching,
  all live Code nodes matched the repo's pre-change version. PI sub-workflow
  `cec1d4aa6a625670` unchanged (`27ba437a-…`). Telegram credentials unchanged.
- `STALE_CAPTURE` reply: "Bu ürün için kayıtlı ürün verisi güncelliğini
  yitirmiş (ASIN: …). Yeni veri toplama şu anda kapalı olduğu için güncel
  olmayan veriyle rapor oluşturulmadı." The live node code was run offline for
  all 9 codes plus an unknown one: 10 distinct texts, no run id, code or token
  in any of them. No real Telegram message was sent.
- **Rollback:** `~/pi-rollback-20261003T073554Z-stale01/` (ROLLBACK.md, online
  n8n DB backup, exported workflows, state). Revert = publish `29c85286-…`
  and restart n8n.
- Note: `n8n import:workflow` deactivates the imported workflow until it is
  published and n8n restarts. Telegram handling was off for roughly 1–2
  minutes (n8n restarted 2026-10-03T07:37:14Z).
- Tests: Core **647/647**. Apify total still 11. Protected Mac DBs unchanged.

---

# Checkpoint — Claude, 2026-10-03 (PI-FRESH-01, capture freshness policy)

Supersedes the deployment state in the PI-CUR-02 section below; the rest of
that section still holds. Verified on `portfolio-server` and locally on 2026-10-03.

- **Deployed Core:** `pi-core:5b6fdfc`, image
  `sha256:e6edee244463b9b466bb2f68fa5a1757c203518084506e33a2875c236b03d71d`,
  built from a `git archive` of core/{Dockerfile,README.md,package.json,src}
  (in-container `src` hash equals the archive's). **Rollback:** `pi-core:40ce4b1`
  (preserved); snapshot + command in `~/pi-rollback-20261003T050920Z-fresh01/`.
  Health ok, ready (schema 3, integrity ok, 0 FK violations), new Apify runs
  `false`, provider `null`, no OpenAI key. n8n and Gotenberg untouched.
  Server compose unchanged: `PI_CORE_CAPTURE_TTL_HOURS` unset → 24h default.
- **Policy:** a reused Apify run is used only if its `startedAt` is within
  the TTL (`capture-freshness.js`). Stale or unknown-age runs holding the
  product → `422 STALE_CAPTURE` with `error.details` (runId, runStartedAt,
  ageHours, ttlHours) when new runs are off; one replacing new run when on.
  An invalid TTL stops the server from starting. Stored data is not deleted or
  rewritten. The analyzer `source_freshness` metric is unchanged.
- **Live check (no writes, no runs):** the deployed source reused
  B0SAMPLE02's stored run `sdPuegdEEdJMwL03d` as fresh (1.64h old, 24h TTL).
  With a 0.5h TTL the same capture returned `STALE_CAPTURE`. Prod row counts
  were identical before and after. Apify total stayed at 11.
- **Consequence:** from **2026-10-04T03:31:35Z** that capture is stale, so
  B0SAMPLE02 reports return `STALE_CAPTURE` until a new run is approved.
- Tests: Core **646/646**. Protected Mac DBs unchanged by hash.
- Gap: n8n's Telegram error branch has no Turkish text for `STALE_CAPTURE`,
  so users get the generic "beklenmeyen bir hata" reply. A safe fallback, but
  vague. Not changed (workflow out of scope).

---

# Checkpoint — Claude, 2026-10-03 (PI-CUR-02, currency normalization)

This section supersedes the 2026-09-15 checkpoint below for deployment state.
Everything here was verified on `portfolio-server` and locally on 2026-10-03.

- **Deployed Core:** `pi-core:40ce4b1`, image
  `sha256:9ae75075d197969398949cd696b2ce4c80ae499cf336ddb796ce80bb2989cd6e`,
  label `source.commit=40ce4b110a557efdf9ae828f2f25da9293ca0459`, built from a
  `git archive` of core/{Dockerfile,README.md,package.json,src} (in-container
  `src` hash equals the archive's). **Rollback:** `pi-core:c179a94`
  (`sha256:f10e00f4…5fe9315`, preserved); snapshot + command in
  `~/pi-rollback-20261003T044335Z-cur02/` (ROLLBACK.md, pi_core_data.tgz, SHA256SUMS).
  Earlier images `e9ec7c6` and `0f7c511` are also still present.
- Local `main` is **not pushed** (ahead of origin/main). The server
  checkout `~/Projects/portfolio-productintelligence` is still at `93e0aed`. Recent
  deploys were built from archives, not from that checkout.
- Live config: health ok; ready (schema 3, integrity ok, 0 FK violations);
  `PI_CORE_ALLOW_NEW_APIFY_RUN=false`; `PI_INTELLIGENCE_PROVIDER=null`; no
  OpenAI key; `APIFY_TOKEN` present via `.env.apify` (reuse of stored captures
  only); no published ports. n8n and Gotenberg were not touched (start times unchanged).
- **Currency:** `c179a94` normalizes the actor's price symbols to ISO 4217
  using storefront context ("$" on amazon.com → USD; "$" without a storefront,
  or on a contradicting one, stays raw-only). `40ce4b1` resolves the "$"
  stored in analyses persisted before that fix through the listing's storefront
  at read time (history, changeSince, metric-history). Stored rows are never
  rewritten. Before: B0SAMPLE02 history said "currency changed ($ -> USD)",
  and the price series kept unit "$", leaving every later USD point out of the
  trend. After: flat at 29.9 USD with all 7 points comparable. Raw evidence
  still reads `{"value":29.9,"currency":"$"}` on every row. The 2 legacy
  analyses and their evidence `normalized_value` still hold "$", by design.
- Tests: Core **633/633**. Apify account run total **11 before and after**
  (latest run 2026-10-03T03:31:34Z, the earlier PI-APIFY-01 window).
  Protected Mac DBs (`data/product-intelligence.db`, `core/data/lagrange.db`)
  unchanged by hash.
- Note: `POST /v1/amazon/history` with `{input}` runs the full report pipeline
  (acquire → persist → analyze); it is not a read-only endpoint. Verification
  probes appended 4 analyses to B0SAMPLE02 from the stored capture.
- Known currency gaps (not fixed): the ISO allowlist in `currency.js` has 21
  codes, so a valid but unlisted code (e.g. HKD) is now kept raw-only where it
  used to pass through. Persisted `reports.report_json` rows from before the fix
  still contain "$", but Core never reads them back.

---

# Recovery checkpoint — Codex, 2026-09-15

This section superseded the historical Claude handoff below.

- Scope remains **Lagrange / Product Intelligence**. Continue autonomously within
  owner boundaries. Researchhub implementation requires a separate explicit transition.
- The interrupted deployment had completed: live Core was `pi-core:599118a`,
  confirmed by image, source hash, health, ready, and real evidence resolution.
- **Current deployed Core:** `pi-core:090d2f9`, image
  `sha256:cfdc92692054c9649c3c1ed3e73b75bca30a4e12001b46a5d91bcf0abaaf4964`.
  **Rollback:** `pi-core:599118a`, image
  `sha256:dbab5cc62431b7a5fc9d832b12840cee1005aede1855118a244e8cc4166b7d80`.
- Canonical deployment remains `portfolio-server:~/services/pi-core/compose.yaml`,
  project `pi-core`, `PI_CORE_IMAGE_TAG=<sha> docker compose -p pi-core up -d --no-deps pi-core`.
  Build from `~/Projects/portfolio-productintelligence/core` after a clean fast-forward.
- Live verification: health/ready/listings, fixture report, comparison/decision,
  14 public evidence resolutions, schema 3, integrity OK, no foreign-key violations
  or broken finding/evidence links. n8n-to-Core succeeds; n8n start time unchanged.
  No published Core ports. `PI_CORE_ALLOW_NEW_APIFY_RUN=false`; Apify token absent.
- **Correctness fix:** duplicate/self comparison was filtered only AFTER persistence.
  The duplicate capture could change product history even though rejected from the
  comparison. `090d2f9` checks normalized identity before source access and writes.
  Live verification proves exactly one snapshot per distinct product per request.
- **Web changes:** `9d705d5` resolves finding/decision evidence with observed value,
  confidence, capture time, limitation, retry, and deep technical ID disclosure.
  `9592ece` binds assessments to the completed report instead of editable next input,
  localizes competitor failures, and adds production-build browser regressions.
  `PI_CORE_API_URL` now supports runtime-only server proxy configuration; the old
  `NEXT_PUBLIC_PI_CORE_API_URL` remains a compatibility fallback.
- Web remains a separately run local Next application per established repository
  instructions. No canonical server-hosted Lagrange web deployment was found.
  Do not claim the web changes are publicly deployed or invent hosting/network changes.
  Production build and isolated local browser execution are verified.
- Baseline: Core **480/480**, Tier A **529/529**, capabilities **64/64**, invariants
  **49/49**, export **58/58**, web typecheck/lint/build all pass. New optional
  `tools/synthetic-validation/run-workflow-browser.js` passes EN/TR evidence,
  selection consistency, multiple competitor errors, network retry, mobile overflow.
  It runs an isolated production Next build with disposable Core and no credentials.
- **Next audit:** finish EN/TR live rendering gaps (metric labels / history chrome /
  language switching), then evaluate other material workflow weaknesses. Evidence
  chain improvements do not yet cover every temporal/comparison claim surface.
- External real-business validation remains blocked on naturally available real
  data or owner-approved acquisition. Fixtures are not real Samplebrand data.
- The owner's complete future Researchhub connector direction is preserved verbatim in
  [RESEARCHHUB-FUTURE-INTEGRATION-DIRECTION.md](docs/planning/RESEARCHHUB-FUTURE-INTEGRATION-DIRECTION.md).
  Surface it at milestone review; do not start connectors during Lagrange work.

---

## Historical handoff (retained for context; deployment status below is stale)

# LAGRANGE — Claude → Codex FINAL handoff

**Date:** 2026-09-15
**Repo:** `portfolio-productintelligence`
**Main SHA:** `b6654bb` (PR #18 merged, merge commit)
**PR #18:** MERGED — https://example.invalid/portfolio/portfolio-productintelligence/pull/18
**Feature branch:** `feature/lagrange-level-up-sprint` (merged, not deleted, safe to delete or leave)

The Lagrange level-up mission is **implemented, independently reviewed twice, validated, and merged to `main`**. This is a short remainder list. Do not re-audit the architecture — every file has comments written for exactly this handoff, and the two review passes already covered the cross-capability composition risks a fresh audit would look for.

## What's on `main` now

Four capability families (OpenAI `IntelligenceProvider`, Voice of Customer, Competitor Intelligence, Decision Intelligence) + a live web vertical slice, built across two passes:

1. **Implementation** (6 commits): the four capability families + product surface.
2. **Hardening, pass 1** (5 commits): an independent correctness-review fork found and fixed a malformed-provider type violation, a comparison domain-factory bypass, a duplicate-subject data-corruption risk (temporal fixture snapshots of one product being compared as if they were different competitors — fixed at the **Core** level with a `DUPLICATE_SUBJECT` guard in both `compare-products.js` and `decide-product.js`, not just a UI filter), a temporal-composition gap (`customer_theme_coverage` wasn't actually tracked over time despite being claimed to), stale React panel state, and an unguarded `fetch()`. Extended `tools/synthetic-validation` with a new Tier A-capabilities suite (11 scenarios, 64 assertions) — this harness is what caught the temporal-composition and duplicate-subject bugs, not a manual review.
3. **Hardening, pass 2** (1 commit): a second independent review focused specifically on cross-capability composition and LLM-hallucination risk. Found and fixed: providers could cite a metric/finding/theme-evidence id that was never actually in the context sent to them (a real "LLM instructions are not a correctness boundary" gap) — `sanitizeInsightCitations()` now strips fabricated citations and drops an insight entirely if every citation it claimed was fake, applied unconditionally to every provider. Also added regression tests proving repeated `decideAmazonProduct` calls (with or without a competitor) never manufacture phantom analyses on the subject's own listing or leak a competitor's analysis onto it — same honest one-observation-per-call semantics the rest of the system already has.

**Final numbers on merged `main`**: `core/test` 426/426 · Tier A 529/529 · Tier A-capabilities 64/64 · invariants 49/49 · export 58/58 · Tier B 100% across all categories · web typecheck/lint/build all clean.

## Remainder — in priority order

### 1. Deploy (characterized, not yet done)
Confirmed on `portfolio-server`: `pi-core` is the **canonical** deployment (`~/services/pi-core/`, private, no published port, healthy) — currently running the **pre-sprint image, tag `d8ac168`**. `~/services/product-intelligence/` is a stale, untouched-since-July directory; likely safe to eventually remove but **not touched or deleted** this session — confirm before acting.

To deploy this sprint: build a `pi-core` image from `main` @ `b6654bb`, redeploy `~/services/pi-core` (minimal redeploy — recreate only that container, nothing else, matching the pattern already established for this service). After deploying, verify: `/health`, `/ready`, `/v1/amazon/report`, `/v1/amazon/history`, `/v1/amazon/compare`, `/v1/amazon/decision`, the fixture demo path, and the web proxy — all against real HTTP, not just that the container is "Up." Preserve `PI_CORE_ALLOW_NEW_APIFY_RUN=false` and the existing private-network boundary; no public exposure.

### 2. Wire `OPENAI_API_KEY` at deploy time — owner action required
No `.env` exists yet for `pi-core` on the server, and n8n's own OpenAI credential is encrypted in its internal store — not safely extractable. Blocks nothing else: every deterministic capability (VoC, Competitor, Decision, all Metrics/Findings) works fully without any LLM provider; only the INFERRED/RECOMMENDED insight layer needs it.

### 3. Real-Samplebrand-data walkthrough — EXTERNAL DATA BLOCKED
Apify free-tier dataset retention had already expired everything before this sprint began (same "point-6" blocker from prior sessions). Not re-investigated live this session, to avoid any risk of a billable call. When a natural (non-deliberately-triggered) dataset becomes available: run the real flow once against Samplebrand's actual product + 2–3 real competitors to confirm the pipeline reads well on non-synthetic input — expected to work (identical code path), just unproven on real data.

### 4. Optional: deeper Tier B/C-style parametric coverage for the new capabilities
Deliberately not done — the mission's "test at minimum" checklist is already satisfied by Tier A-capabilities + `core/test`, and two independent review passes already found real bugs with the current coverage. Worth doing if there's appetite; not a gap in what was required.

## Known non-blockers (informational only)

- `raw_reviews` capability remains correctly `UNSUPPORTED` (no per-review id/date/verified-purchase). `customer_review_themes` (this sprint) is a separate, narrower capability — theme-clustered quotes, not full review rows.
- The new `competitor_mug` fixture (`raw-product-competitor.json`) exists specifically so the zero-cost demo path has a genuinely distinct second product — don't remove it thinking it's redundant with `capture_1/2/3` (which are intentionally the SAME product over time).

## Safety constraints observed throughout (all passes)

Zero new Apify runs. Zero paid resources. `PI_CORE_ALLOW_NEW_APIFY_RUN` untouched (`false`). No secrets committed, logged, or printed anywhere. No Project Pulse, clientapp, Kali, Researchhub, or Catalog Intelligence work. No infrastructure changes made (server was only inspected, read-only). No force-push, no history rewrite — merged via a normal merge commit, full history preserved (21 commits on the feature branch, all intact). Nothing deleted on the server.

---

**For Codex**: verify `git log --oneline -1` on `main` shows `b6654bb` (or later) and `cd core && npm test` shows 426/426 before trusting anything above. Start at §1 (deploy) if that's the priority, or §3 whenever real data exists. No architectural work remains — this is deployment/ops + an external-data wait.
