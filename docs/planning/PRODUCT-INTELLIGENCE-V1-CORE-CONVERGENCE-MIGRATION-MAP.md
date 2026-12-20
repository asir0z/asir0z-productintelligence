# Product Intelligence — Core Convergence: legacy n8n → core migration map

**Phase:** Core Convergence (this document is the deliverable required by that
phase's item 10 — "do NOT rewrite live workflows yet, map responsibilities").
**Scope:** static inspection of the exported workflow JSON in `workflows/`
only. No live n8n workflow was opened, edited, imported, exported, or
activated/deactivated to produce this document — see
`core/README.md` and the root `README.md` for what actually changed this
phase (only `core/`, plus this doc and doc-truth updates).

> **Update (Production Integration phase, branch
> `feature/pi-production-integration`):** the `Run Amazon Actor` and
> `Get dataset items` rows below are now implemented, not just mapped — see
> [`PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md`](PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md)
> for the executed migration, the new `PI Core: Acquire & Analyze` node, and
> exactly what is/isn't live. This file's classifications otherwise still
> hold and are unchanged below.

## Legend

- **KEEP IN N8N** — stays n8n's job; the core does not attempt to replace it.
- **MIGRATE TO CORE** — logic that now has (or will next get) a core
  equivalent; n8n keeps calling it unchanged until n8n is wired to the core
  in a later phase.
- **REPLACE** — the core's approach is a deliberate behavior change, not a
  1:1 port (e.g. deterministic-first instead of AI-first).
- **RETIRE** — no longer needed once the core owns the responsibility.
- **DELIVERY ONLY** — transport/presentation, not domain logic; not the
  core's concern.

## `workflows/Product_Intelligence.json` (17 nodes)

| Node | Responsibility today | Classification | Core equivalent |
|---|---|---|---|
| `Config` | Sets `maxReviews`/actor input | KEEP IN N8N | n8n still owns triggering acquisition until a later phase wires n8n → core |
| `Run Amazon Actor` | Starts/reuses an Apify actor run | MIGRATE TO CORE | `core/src/connectors/amazon/apify-source.js` (already built, PKG-03) — same actor id, same reuse-before-new-run policy |
| `Get dataset items` | Reads Apify dataset | MIGRATE TO CORE | `apify-source.js#getDatasetItems` |
| `Prepare AI Input` | Reformats raw Apify payload for the LLM prompt | REPLACE | `core/src/connectors/amazon/amazon-normalizer.js` — normalizes into Evidence with provenance, not an ad hoc prompt-shaped object |
| `memoli` / `babazula` (buffer memory + `lmChatOpenAi`) | LLM chat model + memory for the first agent | KEEP IN N8N (for now) | No AI provider is wired into the core this phase (explicit stop condition). The core's `IntelligenceProvider` contract (`core/src/intelligence/`) is where a real provider would eventually plug in — not yet connected |
| `Review Intelligence Engine` (LangChain agent) | Free-text AI synthesis of review themes | REPLACE (partially) | Deterministic pieces (rating quality, review volume, consistency checks) now come from `core/src/analysis/deterministic-analyzer.js`. Qualitative theme synthesis from `aiReviewsSummary` text remains an AI-only capability — that's exactly the kind of synthesis an `IntelligenceProvider` would produce, layered on top of, never replacing, the deterministic Evidence/Metrics (see `docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md` §15) |
| `memoli1` / `babazula1` | LLM chat model + memory for the second agent | KEEP IN N8N (for now) | Same as above |
| `Strategy Consultant` (LangChain agent) | AI-generated recommendations/action list | KEEP IN N8N (for now) | The core's `findings`/`recommendations` tables already exist (PKG-01) and this phase's deterministic Findings feed them; AI-authored recommendations are future work, not attempted this phase |
| `Structured Output Parser` | Forces the agent's output into a fixed JSON shape | REPLACE | `core/src/domain/report-model.js#buildReportModel` is the core's canonical structured shape — schema-enforced by the domain layer itself, not by asking an LLM to conform |
| `Build HTML Report` | Fills `templates/report-template.html` with AI output | DELIVERY ONLY | Stays exactly where it is; `ReportModel` is explicitly medium-independent (no HTML in `core/`) so this node is the natural (future) consumer of `ReportModel` JSON instead of raw AI text |
| `Create HTML File` | Writes the filled HTML to a temp file for Gotenberg | DELIVERY ONLY | Unchanged |
| `Generate PDF` | Calls Gotenberg's HTML→PDF endpoint | DELIVERY ONLY | Unchanged — Gotenberg was not touched this phase |
| `Finalize PDF` | Shapes the binary response | DELIVERY ONLY | Unchanged |
| `When clicking 'Execute workflow'` / `When Executed by Another Workflow` | Triggers | KEEP IN N8N | Orchestration remains n8n's job per the domain spec's n8n-role boundary (§20) |

## `workflows/Telegram_Product_Report.json` (10 nodes)

| Node | Responsibility today | Classification | Notes |
|---|---|---|---|
| `Telegram Trigger` | Receives bot updates | DELIVERY ONLY | Transport, not domain logic |
| `Extract Request` | Parses `/command` + args from the message | KEEP IN N8N | Thin, transport-adjacent; not worth moving before a real Telegram↔core wiring phase |
| `Route Request` | Switches on command (`/status`, `/help`, product URL, ...) | KEEP IN N8N | Same |
| `Send Welcome Message` / `Send Help Message` / `Send Invalid Request` / `Send Processing Message` | Static/templated Telegram replies | DELIVERY ONLY | No domain logic |
| `Prepare Workflow Input` | Maps the Telegram message into `Product_Intelligence`'s input contract | KEEP IN N8N | Becomes the future integration point once n8n calls into the core CLI/API instead of running the AI pipeline itself |
| `Run Product Intelligence` | Sub-workflow call | KEEP IN N8N | Orchestration |
| `Send PDF Report` | Delivers the binary | DELIVERY ONLY | Unchanged |

Per exported file state (`"active": true` in the JSON as committed), this is
the live production delivery path — nothing here was touched, imported,
exported, or (de)activated this phase.

## `workflows/Web_Product_Report.json` (6 nodes)

| Node | Responsibility today | Classification | Notes |
|---|---|---|---|
| `Web Report Webhook` | HTTP entrypoint | DELIVERY ONLY | Per the root README, exported `"active": false` — an explicit stop condition this phase was "activating Web Product Report," which was not done |
| `Normalize Request` | Accepts new + legacy request field names | KEEP IN N8N | Thin transport shim |
| `Route Request` | Validates required fields | KEEP IN N8N | Same |
| `Respond Invalid Request` | 400 response | DELIVERY ONLY | |
| `Run Product Intelligence` | Sub-workflow call | KEEP IN N8N | Same as Telegram's |
| `Respond PDF` | 200 + binary response | DELIVERY ONLY | |

## What actually changed vs. what this document only maps

This phase built the core-side half of `MIGRATE TO CORE` / `REPLACE` rows
that already had no core equivalent (deterministic analysis, Metric/Finding/
AnalysisResult/IntelligenceInsight/ReportModel, SQLite persistence for
analyses/reports) and the acquisition-side pieces that already existed
(`apify-source.js`, `amazon-normalizer.js`, PKG-01..03). **No n8n workflow
node was modified, and no workflow was imported/exported/activated.** The
next phase (per the canonical handoff's final line: "The NEXT phase will
integrate n8n/Telegram/Web/Gotenberg around this core") is where
`Prepare AI Input` / `Review Intelligence Engine` / `Strategy Consultant` /
`Build HTML Report` would actually start calling into
`core/src/application/analyze-product.js` instead of duplicating that logic
in workflow JSON — not attempted here per this phase's explicit stop
conditions.
