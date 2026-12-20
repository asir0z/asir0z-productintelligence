# Product Intelligence — Production Integration phase

**Branch:** `feature/pi-production-integration`
**Status:** Implemented on this branch. **Not deployed live.** No live n8n
workflow, credential, or container was mutated to produce this document or
this branch's code.

This is the follow-on to
[`PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`](PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md).
That document mapped legacy n8n responsibilities to core equivalents; this
one implements the first slice of that mapping (acquisition/normalization)
and defines the execution boundary everything else will use.

## 1. Core execution interface — architecture decision

**Decision: a localhost/internal-network-only HTTP service
(`core/src/server.js`), not a CLI/Execute-Command node.**

Options considered:

| Option | Verdict | Why |
|---|---|---|
| n8n `Execute Command` node running the CLI | Rejected | Requires Node.js + this repo's `core/` present *inside* the n8n container image. n8n's official image is a slim Alpine build with no room for a second application's source tree, and that image is owned by Example Stack (`/opt/example-stack/docker-compose.yml`), not this repo — baking `core/` into it is a Example Stack change, and a much larger/more fragile one (rebuilds n8n's image on every `core/` change; spawns a fresh Node process per workflow execution) than the HTTP alternative. |
| n8n importing `core/` modules directly (in-process, if n8n ever ran custom JS) | Rejected explicitly by the handoff — "Do not make n8n import internal core modules directly if that creates fragile coupling." n8n has no supported mechanism for this anyway (its Code node runs a sandboxed subset of JS, no `import` of arbitrary local files). |
| Localhost/internal-network-only HTTP service | **Chosen** | Exactly the pattern n8n already uses for Gotenberg today (`http://gotenberg:3000`, no host port published, reachable only on the shared docker network) — zero new architectural concepts for whoever maintains this stack. `core/` is zero-npm-dependency Node, so the service itself is trivial (`node:http` only, no framework). One process, one clear request/response contract, independently testable over loopback HTTP without n8n. |
| Existing Researchhub/runtime integration | Rejected for this phase | Researchhub is explicitly scoped (see `docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md` §24) to *reusable knowledge*, not runtime business data — routing live product-analysis requests through it would violate that boundary. |

**Contract:**

```
GET  /health              -> { status: "ok", service: "pi-core" }
POST /v1/amazon/report    -> body: { input | product_url | amazon_url | product_id | asin, maxReviews?, requestId? }
                           -> 200: { ...rawAcquiredPayload, piMeta, metrics, findings, warnings, reportModel }
                           -> 4xx/5xx: { error: { code, message }, runId }
```

The 200 response spreads the raw acquired product payload at the top level
(`title`, `brand`, `asin`, `price`, `stars`, `reviewsCount`,
`starsBreakdown`, `aiReviewsSummary`, `features`, ...) — **the exact shape
the legacy "Get dataset items" Apify node used to return** — so the
existing "Prepare AI Input" n8n Code node keeps working completely
unmodified. `piMeta`/`metrics`/`findings`/`warnings`/`reportModel` are
additive fields nothing downstream reads yet.

**Binding:** `core/src/server.js` defaults to `127.0.0.1` — never `0.0.0.0`
— when run directly (dev/CLI use; `PI_CORE_HOST` env override exists but the
default is always loopback-only). Inside the `pi-core` container
(`docker-compose.yml`), `PI_CORE_HOST=0.0.0.0` is explicitly set — required
for any container-to-container docker networking to work at all — but no
host `ports:` mapping is published, so the only reachability is other
containers on the shared `n8n_net` bridge network, identical to Gotenberg's
existing security model. **No new public unauthenticated endpoint was
created** — this is strictly less exposed than the existing `Web Report
Webhook`, which is itself explicitly documented as MVP-only/no-auth in the
root README.

## 2. What is and isn't deployed

**Implemented, offline-tested, on `feature/pi-production-integration`:**
- `core/src/server.js`, `core/src/application/run-amazon-report.js` (the
  execution boundary function both the CLI and HTTP server call),
  `core/src/application/request-normalizer.js`,
  `core/src/observability/events.js`,
  `core/src/rendering/html-report-renderer.js`
- `workflows/Product_Intelligence.json` (repo copy) — `Run Amazon Actor` +
  `Get dataset items` replaced by one `PI Core: Acquire & Analyze` HTTP
  Request node
- `docker-compose.yml` `pi-core` service definition, `core/Dockerfile`

**NOT deployed / NOT done this phase:**
- The `pi-core` container has not been built or started anywhere.
- The live n8n instance (`n8n_portfolio`, Example Stack-owned,
  `/opt/example-stack/docker-compose.yml`) has **not** been touched — no
  export, import, activation change, or credential access. This session had
  no n8n login/API credential (same blocker documented in
  `core/src/connectors/amazon/README.md` from the PKG-02 phase) and did not
  attempt to obtain one.
- Telegram production behavior is unchanged. The live `Product Intelligence`
  and `Telegram Product Report` workflows continue running exactly as
  before this branch existed.
- `n8n_net` does not exist on the live host — the live n8n container runs
  on `example-stack_default` (see §5, Live-state drift). Joining `pi-core` to
  that real network is a Example Stack-repo change, out of this repo's scope.

**To actually go live** (future phase, requires Example Stack coordination and
explicit operator approval — deliberately not attempted here):
1. Add a `pi-core` service to Example Stack's compose file, on
   `example-stack_default` (the network n8n/Gotenberg actually run on).
2. Set `APIFY_TOKEN` for that service from wherever Example Stack already
   manages the Apify credential (never re-derived or guessed here).
3. Decide and set `PI_CORE_ALLOW_NEW_APIFY_RUN` — see §4, this is a real
   product decision (cost-approval), not a technical one.
4. Import the updated `workflows/Product_Intelligence.json` into the live
   n8n instance (via the existing `Save Workflow to Git`/import tooling
   documented in the root README) and manually verify the new node's HTTP
   Request configuration in the n8n UI before activating.
5. Run one Telegram request end-to-end and compare its PDF output against a
   pre-migration baseline before considering the legacy nodes retirable.

## 3. Deterministic analysis in the production path

Already true by construction: `runAmazonReport()` always calls
`analyzeAmazonProduct()` (Core Convergence phase), so every HTTP/CLI
response already carries `identity`, evidence-cited `metrics`, `findings`,
`warnings`, and the full `reportModel` — nothing in n8n needs to duplicate
these calculations in a Code node. The repo copy of the workflow now
consumes them directly: see §6 (report rendering convergence).

## 4. Intelligence / AI migration boundary

Per the handoff's explicit instruction, the legacy `Review Intelligence
Engine` / `Strategy Consultant` LangChain-agent nodes' OpenAI coupling was
**not** ported into `core/`. Instead, the existing provider-neutral
`IntelligenceProvider` contract (Core Convergence phase,
`core/src/intelligence/intelligence-provider.js`) is the target seam. What a
future real provider receives/returns, concretely:

```
analyze({ identity, listing, metrics, findings }) -> Promise<{ insights: IntelligenceInsight[] }>
```

- `identity`/`listing`/`metrics`/`findings` are exactly what
  `analyzeAmazonProduct()` already computed deterministically — a provider
  never re-derives them, only interprets them.
- Each returned `IntelligenceInsight` (`core/src/domain/intelligence-insight.js`)
  carries `provider`, `summary`, `relatedMetricKeys`, `relatedFindingIds`,
  `confidence` — traceable back to the deterministic evidence it's
  commenting on, never a free-floating claim.
- `analyzeAmazonProduct()` persists metrics/findings **before** the provider
  ever runs (`core/src/application/analyze-product.js`) — a provider
  structurally cannot overwrite deterministic state, only append insights.

`html-report-renderer.js` (§6) already demonstrates the intended contract
end-to-end: when `reportModel.intelligenceInsights` is non-empty, its
`summary` text fills `executive_summary`/`recommendations`; when empty
(today, always — null provider only), an explicit
"deterministic-only mode" notice renders instead of a fabricated AI
paragraph.

**Legacy AI nodes remain in the live workflow** (not ported, not deleted)
for exactly the reason the handoff allows: rollback/compatibility until a
real `IntelligenceProvider` exists to replace their qualitative output
(Turkish executive summary, 0-100 health score, ranked recommendations —
none of which have a deterministic equivalent worth fabricating). Retirement
plan: once a provider is wired in and its `IntelligenceInsight` output is
judged good enough (by the operator, on real data, not this session), the
`memoli`/`babazula`/`Review Intelligence Engine`/`memoli1`/`babazula1`/
`Strategy Consultant`/`Structured Output Parser` nodes can be replaced by
reading `reportModel.intelligenceInsights` directly from the `PI Core`
node's response — no new node graph shape needed, since `html-report-renderer.js`
already consumes that exact field.

## 5. Live-state drift found (read-only inspection only)

Discovered via `docker ps`/`docker inspect`/`docker logs` on `portfolio-server`
— **no n8n login, API call, export, or import was performed**; this is
purely container/log inspection, respecting the "don't reveal/recreate
credentials" boundary (no credential was needed for any of it).

1. **`Product_Intelligence.json`'s `active` flag is stale in the repo.**
   Live n8n log: `Activated workflow "Product Intelligence" (ID:
   cec1d4aa6a625670)` — same workflow id as the committed file, but the
   committed file says `"active": false`. Someone activated it live via the
   n8n UI (as the root README's own "Activation" section describes as a
   manual step) without exporting the change back to git. `Telegram Product
   Report` is active in both places (consistent). `Web Product Report` is
   inactive in both (consistent, and per this phase's stop condition,
   intentionally left that way).
2. **n8n and Gotenberg both run under Example Stack's compose project**
   (`com.docker.compose.project: example-stack`,
   `com.docker.compose.project.config_files: /opt/example-stack/docker-compose.yml`),
   on network `example-stack_default` — **not** this repo's `docker-compose.yml`
   / `n8n_net`. This repo's compose file is a reference/dev definition;
   Example Stack's own compose file is what's actually running. This matters
   directly for §2's deployment steps.
3. **The live `gotenberg` container publishes no host port at all**
   (internal-only, docker-network-reachable only) — this repo's
   `docker-compose.yml` documents `3001:3000`. Port 3001 on the host is
   currently occupied by an unrelated service (`project_pulse` / Uptime
   Kuma). This is pre-existing drift, not caused by this branch; flagged
   here because it directly informed `pi-core`'s "no published port"
   design decision (§1) — that's the pattern actually in production today,
   not just what this repo's compose file describes.

None of this was corrected — correcting it means editing Example Stack's own
repo/compose file (a different repository, owned by Example Stack per the root
README's "Runtime ownership" section) and/or re-exporting the live
`Product Intelligence` workflow, both out of this branch's scope and both
requiring operator-level access this session didn't have and didn't try to
obtain.

## 6. Report rendering

`core/src/rendering/html-report-renderer.js` — the reusable half of the
legacy `Build HTML Report` n8n Code node (its `escapeHtml`/`toList`/
`toOrderedList`/`toParagraphs` helpers, ported faithfully) now lives in
`core/`, tested against the real `templates/report-template.html` file with
zero unresolved placeholders. Gotenberg invocation (HTML → PDF) is
unchanged and stays n8n's job — this module never touches Gotenberg or
produces a PDF.

Placeholder-by-placeholder mapping (deterministic-only mode today):

| Placeholder | Source | Notes |
|---|---|---|
| `product_name`, `brand`, `asin` | `reportModel.summary`/`identity` | direct |
| `price`, `rating`, `review_count` | `price_observation`/`rating_quality`/`review_volume` metrics | `-` when `UNAVAILABLE` |
| `score` | — | **always `-`** — no deterministic equivalent to the legacy AI agents' 0-100 score; never fabricated |
| `executive_summary` | `intelligenceInsights` if present, else an honest metric/finding-count sentence | never invented prose |
| `strengths`, `top_actions`, `actions` | `reportModel.opportunities` finding claims | evidence-backed |
| `weaknesses`, `risks` | `reportModel.risks` finding claims | evidence-backed |
| `recommendations` | `intelligenceInsights` summaries if present, else an explicit "requires a configured IntelligenceProvider" notice | never fabricated advice |

**Convergence (repo copy only, not live):** the open design question above
was resolved in favour of the canonical exporter, not this template
renderer. `workflows/Product_Intelligence.json` now runs
`Config → PI Core: Acquire & Analyze (/v1/amazon/report) → PI Core: Render
Report (/v1/amazon/export, format html, locale from Config.report_locale,
default tr) → Create HTML File → Generate PDF (Gotenberg) → Finalize PDF`.
The hand-duplicated `Build HTML Report` Code node and the n8n-side LangChain
agents (`Prepare AI Input`, `Review Intelligence Engine`, `Strategy
Consultant`, their models/memories/parser) are removed from the repo copy:
the PDF is the same canonical report the web app downloads
(`report-export.js`), AI interpretation comes only from pi-core's
`IntelligenceProvider` (rendered as an evidence-cited "AI interpretation"
section, omitted in deterministic-only mode, explicit status on provider
failure). Delivery semantics are Core-owned too: `/v1/amazon/report` returns
a `deliverySummary` (`core/src/domain/delivery-summary.js`: exact identity,
title, finding/risk/opportunity counts, intelligence mode/provider, and at
most 3 RECOMMENDED-tier insights that still cite deterministic evidence,
with their citations). `Finalize PDF` passes it through as
`delivery_summary` (failing rather than falling back to the requested ASIN)
and the Telegram caption only formats it; no score exists anywhere in the
chain. Contract-tested offline in
`core/test/n8n-report-render-contract.test.js`. Not applied to live n8n;
`Config.brand_context` is currently unused (pi-core takes no brand context).
`html-report-renderer.js` + `templates/report-template.html` remain only as
a tested legacy-parity reference.

## 7. Telegram / Web wrappers

No changes needed to `workflows/Telegram_Product_Report.json` or
`workflows/Web_Product_Report.json` — both were already thin transport
(§ mapping doc, KEEP IN N8N / DELIVERY ONLY throughout) before this phase,
verified by the new structural test
(`core/test/workflow-json-structure.test.js`: neither file references
Apify/LangChain node types or an Apify/OpenAI/pi-core URL anywhere). Both
already call the `Product Intelligence` sub-workflow generically — they
will pick up the `PI Core` boundary automatically whenever that
sub-workflow is actually live, with zero wrapper-level change required.
`Web Product Report` remains inactive, per this phase's explicit stop
condition.

## 8. Observability

`core/src/observability/events.js` — one JSON-line event shape
(`{ event: "pi.run", runId, requestId, requestSource, stage, identity, startedAt, finishedAt, durationMs, outcome, errorClass, analysisId, reportId }`)
emitted by both the CLI and the HTTP server (same underlying
`runAmazonReport()` boundary), written to **stderr only** — stdout is
reserved for the actual CLI `--json`/HTTP response payload and must never
be interleaved with a log line (tested: `core/test/cli-report-amazon.test.js`,
`core/test/server.test.js`).

`identity` is reduced to `{ platform, externalId, marketplace }` before
emission — `canonicalUrl` and any other field are dropped. No credential,
Telegram `chat_id`, or raw payload is ever part of an event — verified by
test (`core/test/run-amazon-report.test.js`: "no event ever carries the
APIFY_TOKEN value"; `core/test/observability-events.test.js`: closed-field
assertion). `request-normalizer.js` itself never extracts `chat_id` from a
request in the first place, so it structurally cannot reach the boundary or
an event.

**clientapp integration ("make clientapp Product Intelligence diagnostics
able to understand this path"):** not implemented this phase — that would
mean editing `~/Projects/portfolio-clientapp` (a different repository, a
different branch's worth of work) to parse this event shape or poll
`pi-core`'s `/health`. Documented here as the exact shape clientapp (or
anything else) would need to consume; left as next-phase work rather than a
cross-repo change made without being asked (see REPORT's Next Phase
section).

## 9. n8n configuration findings (read-only; not fixed)

From live `docker logs n8n_portfolio` (read-only, no config changed — the
n8n container is defined in Example Stack's own repo, out of this repo's
ownership per the root README's "Runtime ownership" section):

```
- WEBHOOK_URL -> Use N8N_WEBHOOK_URL instead
- N8N_UNVERIFIED_PACKAGES_ENABLED -> default will change to `false` in a future version
- N8N_RUNNERS_TASK_TIMEOUT -> default will drop from 300s to 60s in a future version
- N8N_COMPRESSION_NODE_MAX_DECOMPRESSED_SIZE_BYTES -> default will drop from 2GiB to 256MiB
- N8N_COMPRESSION_NODE_MAX_ZIP_ENTRIES -> default will drop from 5000 to 1000
- Failed to start Python task runner in internal mode: Python 3 is missing (expected — no
  workflow in this repo uses a Python Code node; not something to "fix" by installing Python)
```

None of these were changed. Every one lives in Example Stack's compose
env — editing them means editing a different repository's file, which is
out of this branch's scope and wasn't attempted. Recommended (not applied)
for Example Stack to consider, each independently:
- Rename `WEBHOOK_URL` → `N8N_WEBHOOK_URL` (same value) — safe, no
  behavior change, silences one deprecation.
- Set `N8N_RUNNERS_TASK_TIMEOUT` explicitly if any workflow run legitimately
  needs more than the future 60s default (the Apify actor call + AI agent
  calls in `Product_Intelligence.json` plausibly could, once the actor
  actually runs rather than reusing an existing dataset) — needs a real
  timing measurement against live data before picking a number, which this
  session didn't have (no live Apify run).
- The other three (unverified packages, compression limits) have no
  evidence in this repo of being relied upon — recommend leaving them at
  n8n's new defaults rather than pinning old behavior "just in case"
  (cargo-culting), per the handoff's own instruction.

## 10. Rollback procedure

Because nothing was deployed live, rollback is almost entirely "don't merge
this branch":

1. **If the branch is never merged:** zero rollback needed — `main` and the
   live n8n instance are both completely untouched.
2. **If `workflows/Product_Intelligence.json` is later imported into n8n**
   and needs reverting: re-import the pre-migration file
   (`git show origin/main:workflows/Product_Intelligence.json`) — the old
   `Run Amazon Actor`/`Get dataset items` nodes and their Apify credential
   reference are fully preserved in that git history, nothing was deleted
   from version control.
3. **If `pi-core` is later deployed and needs to be pulled back out:**
   revert the n8n workflow re-import (step 2) first — the workflow only
   depends on `pi-core` while its HTTP node is wired in — then stop/remove
   the `pi-core` container. No shared state: `pi-core` owns its own SQLite
   file (`data/product-intelligence.db`), never touches n8n's `n8n_data`
   volume.
4. **The legacy AI nodes were never removed**, so even after step 2's
   import, the workflow still runs its full original AI pipeline on
   whatever the `PI Core` node's response contains — no functional gap
   during a rollback window.

## 11. Production verification checklist (for whoever applies this live)

Before considering the migration complete in production:

- [ ] `pi-core` container `docker ps` shows `Up (healthy)`
- [ ] `curl http://pi-core:8890/health` from inside the n8n container (or
      equivalent) returns `{"status":"ok",...}`
- [ ] A manual n8n execution of `Product_Intelligence` with a real ASIN
      completes and produces an identical (or better) PDF vs. a
      pre-migration baseline run
- [ ] `PI Core: Acquire & Analyze` node's output, inspected in the n8n
      execution log, contains the expected raw fields (`title`, `stars`,
      `reviewsCount`, ...) at top level
- [ ] Telegram end-to-end (`/report <url>`) still delivers a PDF
- [ ] No credential value appears in any `pi-core` log line
      (`docker logs pi-core` — should only ever show `pi.run`
      JSON lines and the startup line)
- [ ] `PI_CORE_ALLOW_NEW_APIFY_RUN` is set deliberately, not left at its
      conservative default by accident, if new-product acquisition is
      expected to work in production (see §2 step 3)
