# Lagrange Product Intelligence - Repository Truth & Handoff (2026-10-08)

Supersedes the 2026-10-07 V5 handoff (same file, renamed). That version described HEAD `3585ac9` and 681 tests; 42 commits have landed since.

## 1. Executive State

- V5 Decision Intelligence, the business analytics stages, the delivery contract / consumer surface / HTTP API and the first-party evidence foundations are implemented and tested.
- Phase 5 (first real provider: Amazon SP-API) is implemented through **Step 4 in code**. The **live smoke has not run**: no SP-API credentials exist on the development machine, so its state is `BLOCKED_AUTH_CONFIGURATION`.
- No contract or product behavior changed in this handoff update. `ProductIntelligenceResponse` remains v1.0.

## 2. Repository Identity

| Item | Value |
|---|---|
| Path | `C:\Users\developer\.researchhub-agent\repos\portfolio-productintelligence` |
| Branch | `main` (local only; ahead of `origin/main`, not pushed) |
| HEAD at time of writing | `dc131b3` feat(lagrange): add gated amazon sales and traffic live smoke |
| Remote | `origin git@github.com:portfolio/portfolio-productintelligence.git` |

## 3. Test Truth (verified 2026-10-08)

`npm test` in `core/`: **1100 tests — 1099 passed, 0 failed, 1 skipped**, ~6.4 s.
The skipped test is `LIVE Amazon Sales & Traffic smoke`, which only runs with `LAGRANGE_AMAZON_LIVE_SMOKE=1`.

## 4. What Landed Since 3585ac9

| Area | Commits (oldest → newest, abridged) |
|---|---|
| V5 Decision Intelligence | `bad4043` deltaClassification · `d90de14` decision domain contract · `3302ee9` synthesis · `969a23b`/`8e9207d` rendering · `0f3bd58` candidates · `0bb3e68` deterministic ranking · `5e70bc6` sufficiency & knowledge gaps · `514c3cb` rank/priority display |
| Cost & capability | `28ece43` cost-aware acquisition planning · `e562a48` execution cost telemetry · `67ae995` intent→capability layer |
| Agent & intent | `96c4363` independent agent boundary · `b47fa18`…`b761ba6` natural-language intent interpreter, hardened |
| Business analytics | `c51e4bb` canonical metric layer · `8fdd895` diagnostics · `2188643` segmentation · `b870b17` forecasting readiness · `782b192` causal measurement · `0bb5754`/`e13b2b7` stage orchestration, phase closed |
| Delivery | `dba4896` delivery contract · `e96d2b2`/`d94c59e` consumer surface · `966867e` HTTP API · `ee07fe5` unified runtime wiring |
| First-party evidence | `6292e2c` evidence expansion roadmap · `176e542`/`a19d0ae` seller operational evidence + local import · `c4ea095` decision sufficiency lift · `2bc0dd6`/`0598678` storefront funnel evidence · `328e0fd` metric applicability & decision ordering |
| Phase 5 – Amazon SP-API | `7dd7211` provider selection · `0f4a3ca` Step 2 Sales & Traffic normalizer (fixture-first) · `98b792a` Step 3 LWA auth boundary · `dc131b3` Step 4 gated live smoke |

## 5. Architecture Map (core/src)

- `domain/` — metrics, findings, decisions (`decision-output.js`), analytics stages (`diagnostic.js`, `segmentation.js`, `forecasting.js`, `causal.js`), evidence families (`operational-evidence.js`, `storefront-funnel.js`), `metric-registry.js`, `metric-applicability.js`.
- `analysis/` — deterministic analyzers, comparison, decision synthesis.
- `application/` — `run-product-intelligence.js` and `delivery-adapter.js` (produce `ProductIntelligenceResponse`), `acquisition-planner.js`, `capability-resolver.js`, `agent-boundary.js`, `analytics-orchestrator.js`, import boundaries (`import-operational-evidence.js`, `import-storefront-funnel-evidence.js`, `import-transaction.js`, `import-amazon-sales-traffic.js`), `amazon-sales-traffic-smoke.js`.
- `connectors/` — `amazon/` (public scraping via Apify), `amazon-sp-api/` (`config.js`, `auth.js`, `reports-client.js`, `sales-traffic-normalizer.js`), `operational-import/`, `storefront-import/`.
- `persistence/` — SQLite (`db.js`, `repository.js`, `migrations/`).
- `server.js` (HTTP API), `cli.js`.

Detailed provider docs: `docs/provider-selection.md`, `docs/providers/amazon-sales-traffic.md`, `docs/providers/amazon-auth.md`, `docs/providers/amazon-live-smoke.md`.

## 6. Phase 5 Status (Amazon SP-API)

| Step | Scope | Status |
|---|---|---|
| 2 | Fixture-first Sales & Traffic normalizer and import | Done, offline tests |
| 3 | LWA auth and config boundary | Done, fake transport only |
| 4 | Gated read-only live smoke (1 account, 1 marketplace, 1 child ASIN, 1 month) | **Code done; live run BLOCKED_AUTH_CONFIGURATION** |
| 5 | History, revisions, backfill, FBA returns | Not started (see §9) |

Unverified until a real run: Brand Analytics role, real document shape, reporting time zone, and whether `orderedProductSales` includes tax (so `grossRevenue` stays UNKNOWN).

## 7. Amazon SP-API Sandbox — Research Conclusion

Operator research (2026-10-08, not re-run in this session): the SP-API sandbox **does not provide meaningful live validation for Sales & Traffic**. Sandbox endpoints return canned/mocked responses rather than a real seller's report, so they cannot confirm the Brand Analytics role, the real document shape, the reporting time zone or tax treatment — the exact open questions of Step 4. Sandbox is therefore not a substitute for the live smoke and is not planned.

## 8. Next Operator Dependency — Sunday 2026-10-11, Samplebrand

Attempt the real Step 4 validation with the **authorized Samplebrand seller account** (Samplebrand is the first tenant, not the product):

1. As the account's Primary User, self-authorize the private SP-API app (see `docs/providers/amazon-auth.md`).
2. Export the five `LAGRANGE_AMAZON_SP_API_*` variables plus `LAGRANGE_AMAZON_SMOKE_CHILD_ASIN` from a secret store into a single shell. Never into the repo, CLI flags or logs.
3. Run `LAGRANGE_AMAZON_LIVE_SMOKE=1 node core/src/cli.js amazon-smoke-sales-traffic --month 2026-09 > smoke-result.json`.
4. Outcomes: `SUCCESS` closes Step 4; `BLOCKED_PERMISSION` means no Brand Analytics role, so provider selection must be revisited (fallback: Shopify operational-only, per `docs/provider-selection.md`).

The smoke is free and read-only, and it writes only to an isolated temporary database.

## 9. Planned Work

- **Done after this handoff's checkpoint:** provider-independent revision/supersede policy in the import boundaries (`docs/evidence-revisions.md`; migration 004, `schema_version` 4). Not wired to Amazon yet.
- **Waits on the live smoke:** Amazon backfill and incremental sync, FBA returns (needs the Amazon Fulfillment role), `grossRevenue` mapping.
- **Backlog:** `server.js` `ERROR_STATUS` has no entries for `AmazonSpApiError` codes (unknown codes fall back to 500). Not reachable over HTTP today.

## 10. Phase 6 Option — Keepa (future evaluation only)

Keepa was proposed as a Phase 6 source of public price/rank history. It is recorded here **only as an option to evaluate later**. No subscription, API key or integration has been started, and none should be without an explicit owner decision and a cost review against `LAGRANGE_COST_CAPABILITY_AUDIT_2026-10-07.md`.

## 11. Guardrails (unchanged)

- No paid API (Apify, Keepa, OpenAI) or new subscription without owner approval.
- Secrets only from the environment. Never in the repo, CLI arguments, logs or evidence.
- Unknown is never zero; provider percentages are never canonical; no Amazon-specific fields in `ProductIntelligenceResponse` v1.0.

## 12. Working Tree Hygiene (2026-10-08)

- `v5_history.json` had a local regeneration diff (from `diag.js`). A semantic comparison found 0 differences beyond runtime UUIDs and clock timestamps, so it was reverted.
- `/scratch/` (one-shot codemod scripts whose changes are already in `core/src` and `docs/`) and `/full_plan.json` (a `planOnly` response sample) are now git-ignored. They were kept on disk, not deleted.
- Still **tracked** at the repository root and candidates for a later, owner-approved cleanup: `gpt-*.json`, `generate_v4.js`, `generate_v5.js`, `diag.js`, `inspect_html.js`, `print_reasons.js`, `test-*.js`, `lagrange_full_Competitor_v5*.html`, `v5_decision.json`, `v5_history.json`, `tmp/test-results.txt`.
- `docs/HANDOFF.md` (2026-07-20) predates all of this work and is stale.
