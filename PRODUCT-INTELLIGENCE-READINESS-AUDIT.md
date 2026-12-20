# PRODUCT INTELLIGENCE — READINESS AUDIT (Phase A)

**Date:** 2026-08-31
**Repository:** `~/Projects/portfolio-productintelligence`
**Branch at audit start:** `main`
**HEAD at audit start / end of Phase A checkpoint:** `0e11b6d` (`fix(core): deterministic baseline for changeSince diff`)
**Remote HEAD (`origin/main`):** `0e11b6d` — **in sync, 0 ahead / 0 behind**
**Working tree at audit start:** clean except two untracked mission-input files (`.claude-yolo/`, `MISSION.md`)

## Verdict

**READY_WITH_KNOWN_LIMITATIONS**

The canonical development surface (`core/`) is clean, fully offline-tested (114/114),
zero-dependency, in sync with origin, and has validated migrations. Development can
proceed. Known limitations (none blocking) are listed at the end.

---

## 1. Ecosystem discovery

`~/Projects/portfolio-*` repos inspected read-only. Classification against Product
Intelligence's boundaries:

| Repo | Branch / HEAD | State | Relationship to Product Intelligence | Class |
|---|---|---|---|---|
| **portfolio-productintelligence** | `main` @ `0e11b6d` | clean (mission files untracked) | subject repo | — |
| portfolio-clientapp | `master` @ `1a9e50f` | 1 modified doc (`docs/PI_ESP32_EDGE_NODE.md`) | `clientapp/providers/product_intelligence_provider.py` — **read-only operational observability** of PI's *production* n8n+Gotenberg stack (containers up? last pipeline execution status? execution trends). Never reads n8n execution payloads, never calls Apify, never consumes PI's domain output (listings / metrics / findings / ReportModel). Imposes **no API contract on `core/`**. | RELEVANT CONTEXT |
| portfolio-researchhub | `main` @ `1726cfc` | clean | Only unrelated `study/` mentions of the phrase "product intelligence". **No Product Intelligence ↔ Researchhub contract exists.** Domain spec §24 explicitly requires PI to not depend on Researchhub. | RELEVANT CONTEXT (boundary only) |
| portfolio-stack | `main` @ `bd8350c` (ahead 1) | clean | Owns PI **production** deployment: n8n `1.123.66` + Gotenberg `8-chromium` at `n8n.example.invalid` (cutover complete 2026-07-22). Runbooks only; not a code dependency of `core/`. | RELEVANT CONTEXT |
| portfolio-assistantapp | `main` @ `c070243` (ahead 1) | 1 modified dotfile | Future idea `so status productintelligence` (health passthrough). Nothing built against `core/`. | RELEVANT CONTEXT |
| portfolio-runtime | `main` @ `d8f2904` (ahead 1) | clean | Researchhub daily/personal operational state. No PI overlap. | UNRELATED |
| portfolio-trackerapp | `feat/training-nutrition-domain` @ `23a8638` | many untracked | Wearable / fitness / nutrition. No PI overlap. | UNRELATED |
| portfolio-native | `fix/researchhub-project-tags-optional` @ `23541f6` | — | macOS Home graph / Researchhub project entities. No PI contract. | UNRELATED |
| portfolio-web | `docs/private-home-surface-reconcile` @ `e729548` | 1 untracked doc | Marketing / public site. References PI only as a portfolio project. | UNRELATED |
| portfolio-apple / -controlplane / -researchhub-mobile-api / -communityapp / -embedded-client / -pentest / -clientapp-windows | — | — | No Product Intelligence boundary. | UNRELATED |

**No DIRECT DEPENDENCY / CONTRACT SOURCE exists for `core/`.** This is by design —
`core/` is deliberately marketplace-independent and standalone
(`docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md` §12, §24; `core/README.md`).

---

## 2. Repository truth — actual architecture

Two distinct layers live in this repo:

### Legacy production pipeline (unchanged, not touched this mission)
`workflows/*.json` (n8n) + `templates/*.html` + Gotenberg + Telegram. This is what
runs in production today (`n8n.example.invalid`). Exported workflow JSON only — no live
n8n workflow was opened, imported, exported, or (de)activated.

### Canonical core (`core/`) — the active development surface
Plain Node.js ESM, **zero npm dependencies**, Node ≥ 22.5 (built-in `node:sqlite`,
`node:test`, `fetch`). Real flow:

```
input (ASIN | Amazon URL)
  → identify            connectors/amazon/amazon-input.js      (offline parse, no network)
  → acquire             connectors/amazon/{fixture,apify}-source.js
                          fixture = offline canned payload
                          apify   = live, opt-in, reuse-existing-run-only, never auto-bills
  → normalize           connectors/amazon/amazon-normalizer.js (raw → Evidence rows w/ provenance;
                                                                 missing fields stay absent, never guessed)
  → persist snapshot    persistence/repository.js + SQLite (snapshots, evidence, sync_runs)
  → deterministic       analysis/deterministic-analyzer.js     (9 Metrics: rating_quality,
    analyze                                                      review_volume, price_observation,
                                                                 discount_relation, data_completeness,
                                                                 seller_availability,
                                                                 rating_review_consistency,
                                                                 source_freshness, evidence_confidence)
  → persist analysis    analyses table (metrics_json) + findings/finding_evidence
  → diff vs previous    analysis/analysis-diff.js (analysis-diff-v1) → changeSince (last two analyses only)
  → intelligence        intelligence/null-intelligence-provider.js (default; no AI provider wired in)
  → build report        domain/report-model.js → canonical medium-independent ReportModel
  → persist report      reports table (report_json)
```

Presentation entry point: `core/src/cli.js` (`inspect-amazon`, `report-amazon`) —
a dev/machine validation CLI, **not** the planned `pi` TUI.

### Boundary ownership

| Concern | Owner |
|---|---|
| Domain entities (Tenant → Store → ChannelAccount → Listing → CanonicalProduct; Evidence, Snapshot, Metric, Finding, AnalysisResult, IntelligenceInsight, ReportModel) | Product Intelligence `core/` |
| Acquisition boundary | `core/` connectors (Amazon today; contract is marketplace-generic) |
| Persistence boundary | `core/` SQLite via `persistence/repository.js` |
| Normalization boundary | `core/` `amazon-normalizer.js` (raw payload → Evidence) |
| Derived-intelligence boundary | `core/` `analysis/*` (deterministic) + `intelligence/*` contract (no provider) |
| Presentation boundary | `core/src/cli.js` now; n8n/Gotenberg/Telegram in production; web frozen |
| Orchestration / delivery | n8n (production), owned operationally by Example Stack |
| **Not owned by PI:** AI reasoning/ontology (Researchhub), device/action execution (clientapp), personal daily state (Runtime), wearable/fitness (Project Pulse), operator env (assistantapp), production runtime/recovery (Example Stack) | siblings |

---

## 3. Git synchronization

- `git fetch --all --prune` — clean, nothing new.
- `main` == `origin/main` == `0e11b6d`. No fast-forward needed, no divergence.
- Preserved remote feature branch: `origin/feature/pi-production-integration` @ `dc0f51c`
  (unmerged "Production Integration layer" work — **left untouched**).
- Local branches `core/analysis-change-detection` (`96f5bb9`) and
  `core/deterministic-changesince-baseline` (`0e11b6d`) are both already merged
  into `main` (ancestors of HEAD) — left in place, no deletion.
- No stashes. No detached HEAD. No unexpected divergence anywhere.

---

## 4. Dependency / toolchain audit

| Package set | Manager | Lockfile | Result |
|---|---|---|---|
| `core/` | npm (scripts only) | none needed — **zero dependencies** | `engines.node >=22.5.0`; running Node `v24.18.0` ✓. Nothing to audit. |
| `apps/web/` | npm | `package-lock.json` (in sync) | Next.js `16.2.10` + React `19.2.4`. **6 high-severity transitive advisories** (`postcss`, `sharp`, and their `nanoid`/`js-yaml` deps). |

### Change applied (Phase A, low-risk, validated)

`apps/web`: **`next` `16.2.10` → `16.3.3`** (current `latest`, minor bump) +
`eslint-config-next` to match + `npm audit fix` (non-`--force`, semver-compatible).

- **Before:** 6 high-severity vulnerabilities.
- **After:** **0 vulnerabilities.**
- Validated: `tsc --noEmit` clean, `eslint` clean, `next build` succeeds (4/4 static
  pages) — all three unchanged from before the bump.
- No major-version upgrade. Versions kept exact-pinned to match the repo's existing
  convention. `react` / `react-dom` / `tailwindcss` / `typescript` untouched.

`apps/web` is frozen and not on the Phase B path (domain spec §19) — this is a
security-only maintenance bump, done as its own commit, nothing else in the web app
was modified.

No `core/` dependency changes (there are none to make).

---

## 5. Cleanup

Full `git ls-files` reviewed. Findings:

| Item | Class | Action |
|---|---|---|
| `.claude-yolo/`, `MISSION.md` (untracked) | KEEP | Mission input/audit-workspace files. Not committed to `main`. |
| `data/product-intelligence.db` | KEEP (gitignored) | Real dev DB — never touched. `PRAGMA integrity_check` = `ok`, `foreign_key_check` clean. |
| `apps/web/tsconfig.tsbuildinfo`, `apps/web/.next/` | already ignored | `apps/web/.gitignore` covers `*.tsbuildinfo` + `/.next/`. Not tracked. |
| Tracked generated artifacts / stale build dirs / `.DS_Store` / backups / secret files / duplicate fixtures | NONE FOUND | — |
| `apps/web/tsconfig.tsbuildinfo` not covered by root `.gitignore` | SHOULD IGNORE (minor) | Non-blocking; the nested `apps/web/.gitignore` already handles it. Noted in next-steps. |
| Dead imports / unreachable code in `core/` | NONE FOUND | Every `core/src` module is imported by application/CLI/test. |

No files removed — nothing met the "SAFE TO REMOVE" bar without a real cleanup need.

---

## 6. SQLite / database integrity

- **Schema source of truth:** `core/src/persistence/migrations/NNN_*.sql`, applied
  once each, tracked in `schema_migrations`, every DDL uses `IF NOT EXISTS`, each
  migration wrapped in `BEGIN/COMMIT` with `ROLLBACK` on failure (`db.js`).
- **Migrations:** `001_initial.sql` (domain foundation), `002_analysis_reports.sql`
  (additive `analyses` / `reports`). `002` alters no existing table.
- **Disposable-DB validation (this mission):** fresh `initDb(<tmp>)` →
  `schema_version: 2`, both migrations recorded; reopening the same file is
  idempotent (no re-apply); temp DB deleted. Real data DB never used for this.
- **Indexes:** present on every FK / hot lookup path (`idx_evidence_listing_type`,
  `idx_snapshots_listing_captured`, `idx_analyses_listing`, `idx_reports_listing`,
  `idx_sync_runs_listing_started`, …).
- **Foreign keys:** `PRAGMA foreign_keys = ON` at every open; declared on all
  child tables.
- **Uniqueness:** `listings (channel_account_id, external_id)`,
  `reviews (listing_id, external_review_id)`, migration/link-table PKs.
- **Transactions:** migrations are transactional; `repository.js` writes are single
  statements (SQLite autocommit) — acceptable at current single-writer CLI scale.
- **Repository abstraction:** all SQL is inside `persistence/repository.js`;
  application/connector code never writes raw SQL.
- **Determinism fix already in tree:** `getLatestAnalysisForListing` +
  `generated_at DESC, rowid DESC` tiebreak (`0e11b6d`) — the changeSince baseline
  is now deterministic even when two analyses share a millisecond.
- **Test/fixture isolation:** the whole `core/` suite runs against `:memory:` or
  per-test temp files; no test touches `data/product-intelligence.db`.

Real dev DB (read-only inspection): 1 listing, 70 snapshots, 48 analyses, 48 reports
— i.e. substantial per-listing history already accumulated and currently only
queryable as "last two analyses" via `changeSince`.

---

## 7. Connector / acquisition audit

| Aspect | Amazon connector |
|---|---|
| Modes | `fixture-source.js` (offline canned payload) / `apify-source.js` (live) |
| Live cost safety | `apify-source.js` **reuses an existing completed run's dataset only**; refuses to start a new (billable) run unless `options.allowNewRun` is explicitly passed. The CLI never exposes `allowNewRun`. `APIFY_TOKEN` is read from the environment, never hardcoded, never logged, never put in an error/URL string. |
| Pagination | Single product payload per acquisition (`items[0]`); actor input caps `maxReviews` (default 5) — goal is schema validation, not dataset collection. |
| Retries / rate limiting | HTTP status mapped to typed `ConnectorError` (`RATE_LIMITED` 429, `AUTH_REQUIRED` 401/403, `ACQUISITION_FAILED`, `PAYLOAD_INVALID`); `AbortSignal.timeout(60s)`. No automatic retry loop (deliberate — caller decides). |
| Failures | `sync_runs` row is written `running` → `completed`/`failed`; the error message is persisted, the error is rethrown. |
| Provenance | Every Evidence row carries `source_type` / `source_method` / `source_reference` (`apify:run:<id>/dataset:<id>` or `fixture:<path>`); Snapshot preserves `raw_payload` verbatim. |
| Source IDs | ASIN via `amazon-input.js` (bare ASIN or URL, 20 marketplaces mapped, unknown host still parses as `marketplace: 'UNKNOWN'`, never guessed). |
| Duplicate handling | `upsertListing` is idempotent on `(channel_account_id, external_id)` — re-acquiring updates the listing in place and adds a new Snapshot, never a duplicate listing. |
| Timestamps | `captured_at` on snapshot + every evidence row; ISO-8601. |
| Normalization | Price / list_price normalized **only** as unambiguous `{amount, currency}`; formatted-only prices stay raw. Rating / review_count never coerced from `""`/`"N/A"`/`null` to `0`. `aiReviewsSummary` → a single `provider_review_summary` evidence row, **never** `Review` rows (source is `SUMMARY_ONLY` — no per-review data). |
| Raw payload policy | Full raw payload stored on `snapshots.raw_payload`; normalization is separate so the original is never lost. |
| Test coverage | `amazon-connector.test.js`, `amazon-sqlite-integration.test.js`, `apify-source.test.js` (mocked HTTP, offline), `inspect-amazon-product.test.js`, fixtures `raw-product{,-sparse,-second-capture}.json`. |

**Live Apify validation status: BLOCKED-BY-DESIGN, not a defect.** No `APIFY_TOKEN`
in this environment; n8n's credential store is not readable. This is the intended
zero-cost posture. Not a Phase A blocker.

**Paid external requests this mission: 0.**

---

## 8. Data quality

Provenance + normalized-field preservation verified against
`docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md` §8/§10/§15:

- Preserved: source reference, canonical URL, marketplace, title, brand, price
  `{amount,currency}`, list_price, availability, rating, review_count, features,
  category, category_rank, variants, seller name, images, provider review summary
  — each as its own typed Evidence row **only when actually present**.
- Unstable IDs: internal PK is always a generated UUID; ASIN is `listings.external_id`,
  never the PK.
- Duplicate products: prevented by the `(channel_account_id, external_id)` upsert.
- Currency/locale parsing: numeric-amount-only rule; cross-currency discount
  comparison explicitly refuses (`UNAVAILABLE: "different currencies"`).
- Null semantics: `AVAILABLE` + value **or** `UNAVAILABLE` + reason — never a guessed
  value; missing evidence types are surfaced by the `data_completeness` metric.
- Schema drift: normalizer maps by explicit field name and type-checks each; unknown
  fields are ignored, not persisted as noise.

---

## 9. Observability / security

- No hardcoded secrets in `core/` (grep: no token/key/password literals). `.env*`
  gitignored except `.env.example`. `APIFY_TOKEN` env-only.
- SQL injection: not possible via `repository.js` — every statement is a prepared
  statement with bound `?` params; the one interpolated identifier
  (`getOrCreateByName` table name in `cli.js`) is a hardcoded literal, never user input.
- Shell/path handling: `--fixture <path>` is `readFileSync`'d as given (local dev
  tool, not a server surface). `cli-report-amazon.test.js` asserts `--json` emits
  clean parseable JSON with no ANSI / log leakage.
- API input validation: `amazon-input.js` rejects anything that isn't a plausible
  ASIN or Amazon URL with a typed `ConnectorError`.
- Production/test separation: tests never touch the real DB or the network.
- No tracked secret files found.

---

## 10. Baseline validation (recorded before Phase B)

| Gate | Command | Result | Notes |
|---|---|---|---|
| `core/` frozen-dep check | n/a | **SKIP** | zero dependencies, nothing to freeze |
| `core/` lint | n/a | **SKIP** | no linter configured for `core/` |
| `core/` typecheck | n/a | **SKIP** | plain JS, no TS in `core/` |
| `core/` unit + integration tests | `cd core && npm test` | **PASS — 114/114**, 0 fail, 0 skip | fully offline |
| `core/` migration validation | disposable-DB `initDb` | **PASS** | see §6 |
| connector fixture tests | (part of `npm test`) | **PASS** | offline, mocked HTTP |
| `apps/web` typecheck | `npx tsc --noEmit` | **PASS** | after the `next` bump |
| `apps/web` lint | `npx eslint` | **PASS** | after the `next` bump |
| `apps/web` build | `npx next build` | **PASS** | 4/4 static pages, after the `next` bump |
| `apps/web` audit | `npm audit` | **PASS — 0 vulnerabilities** | was 6 high before Phase A |
| `git diff --check` | — | **PASS** | no whitespace errors |
| docker build | — | **SKIP** | `docker-compose.yml` is the production n8n+Gotenberg stack (images pulled, nothing built here); owned operationally by Example Stack |
| CLI smoke | `node core/src/cli.js report-amazon B0FIXTURE1 --fixture … --json` | **PASS** | exercised by `cli-report-amazon.test.js` |

No CI is configured (`.github/workflows/` is empty) — `cd core && npm test` is the
canonical gate.

All failures classification: **none.**

---

## 11. Optimization

No measured or obvious performance problems found in the Phase B target area.
`0e11b6d` already replaced a "load every historical analysis, take `[0]`" pattern
with a single-row `getLatestAnalysisForListing` query. No duplicate DB reads,
repeated normalization, or missing indexes on hot paths were identified that would
justify a change this mission. Not forcing an optimization where none is warranted
(mission §13).

---

## Known limitations (none blocking Phase B)

1. **`apps/web` is frozen** (domain spec §19). It renders mock data only and is not
   wired to `core/`. The `next 16.3.3` bump keeps it building and vuln-free; no
   further web work is in scope.
2. **Live Apify acquisition is unvalidated** — blocked by design (no token, zero-cost
   posture). All acquisition work stays fixture-backed.
3. **No AI/Researchhub integration path exists** — there is no Product Intelligence ↔
   Researchhub contract in the ecosystem, and the domain spec forbids depending on one.
   Phase B must deliver **deterministic, non-AI** value. (No proposal doc is
   warranted: PI is specified to remain independently useful without Researchhub; a
   contract is a future opt-in, not a current blocker.)
4. **`core/` has no linter / typechecker / CI.** Acceptable for a zero-dep ESM
   package validated by an exhaustive `node:test` suite, but worth adding later.
5. Root `.gitignore` doesn't list `apps/web/tsconfig.tsbuildinfo` (the nested
   `apps/web/.gitignore` does — cosmetic only).

---

## Phase A deliverable status

Checkpoint established: **synchronized** (main == origin/main), **cleaned** (nothing
to remove; DB integrity ok), **optimized** (no warranted change), **selectively
upgraded** (`next` 16.2.10 → 16.3.3, 6 high vulns → 0, fully validated),
**validated** (`core/` 114/114 offline; web typecheck/lint/build/audit green),
**documented** (this file).

→ Proceeding to Phase B (verdict is not BLOCKED).
