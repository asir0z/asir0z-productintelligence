# Portfolio — Execution Constitution

**Status:** Active  
**Effective:** 20 July 2026 → 18 October 2026 (90 days)  
**Supersedes:** Further analysis documents until 90-day review  
**Parent documents:** System Review v1 · Product Review v1 · Company Review v1  

> **This document expires in 90 days.**  
> It is intentionally temporary — an experiment contract, not a permanent constitution.  
> Every decision inside must be revalidated using evidence at the 90-day review.  
> **If reality disagrees with this document, reality wins.**

This document does not analyze. It decides.

**Important:** Nothing here is an architectural commitment. Each decision is a **90-day learning bet**. Returning to web, adding a store, or changing channel priority after day 90 is not a violation — it is the intended outcome when evidence demands it.

> *Focus is also a compound advantage.* Concentration compounds over time, not only data.

---

## North Star (90 Days)

> **Prove that sellers will pay for decisions — and that tracking outcomes makes the next decision better.**

Not: platform, Core, benchmarks, dashboard, second marketplace.

---

## The Five Decisions

### Decision 1 — 90-day experiment: Telegram-only (not an architecture choice)

| Field | Content |
|-------|---------|
| **Context** | Web UI is demo-only. API contract with n8n is broken. Telegram workflow is complete. Zero validated users. We need to learn where sellers act — not pick a forever channel. |
| **Decision** | **Learning bet:** For 90 days only, invest go-to-market and delivery effort in Telegram. Web stays in demo mode; no engineering time on web↔n8n integration during this window. |
| **Alternatives rejected** | Fix web integration now · Dual-channel launch · Build dashboard · Declaring Telegram permanent |
| **Why now** | Lowest-friction hypothesis to test first. Product Review suggested Telegram-first; this decision tests it — it does not enshrine it. |
| **Success metric** | ≥10 reports delivered via Telegram from ≥3 distinct users within 90 days. |
| **Kill criteria** | If <3 reports in first 30 days after bot activation → stop and diagnose (activation failure vs product rejection). If 30 days pass with zero external users beyond founder → channel hypothesis weak; **re-evaluate web or another channel** — not a constitution breach. Run Decision 3 before any infra work. |

---

### Decision 2 — Minimum Viable Flywheel (spreadsheet, not database)

| Field | Content |
|-------|---------|
| **Context** | Company Review: nothing compounds today. Every report is stateless. Building knowledge infra before usage proof is premature. |
| **Decision** | After **every** Telegram report, send two follow-up messages: (1) *"Which of the top 3 actions will you take?"* (2) 30 days later: *"What changed?"* Log responses in a **spreadsheet** (Date, ASIN, Actions offered, Action taken Y/N, Outcome note). No database. No app. |
| **Alternatives rejected** | Report Store · PostgreSQL · Theme taxonomy pipeline · Knowledge graph · Outcome-calibrated ML |
| **Why now** | Cheapest possible test of the company thesis (compound loop). If humans won't answer two questions, no infra will save it. |
| **Success metric** | ≥5 complete outcome cycles (report → action logged → 30-day follow-up answered) within 90 days. |
| **Kill criteria** | If 0 follow-up responses after 10 reports → reports aren't valuable enough to track. Pivot from PDF to inline Telegram action summary (Product Review Experiment 2). Do not build persistence until response rate ≥30%. |

---

### Decision 3 — Five-user paid pilot (symbolic price is fine)

| Field | Content |
|-------|---------|
| **Context** | Zero willingness-to-pay evidence. Usage without payment proves nothing about business. |
| **Decision** | Run a **5-user pilot**: Samplebrand (internal) + 4 external Amazon sellers. Charge a **non-zero price** (suggested: ₺500–₺2,000 per report or ₺2,000/month for 4 reports). Manual invoicing (IBAN / Stripe link). No billing system. |
| **Alternatives rejected** | Free beta at scale · SaaS subscription launch · Enterprise sales · Agency white-label |
| **Why now** | Payment is the only honest signal. Product Review: real competitor is "do nothing" and ChatGPT — free users won't reveal this. |
| **Success metric** | ≥3 of 5 users pay at least once within 90 days. |
| **Kill criteria** | If 0/5 pay after direct founder outreach with demo PDF → **value proposition is broken.** Stop infra work. Run 5 customer interviews before any build. If 1–2/5 pay → niche exists but positioning wrong; revise PDF content (Decision 4) before scaling. |

---

### Decision 4 — Ship listing recommendations in PDF (one section, not a new pipeline)

| Field | Content |
|-------|---------|
| **Context** | Product Review: highest-value content is likely Actions + Listing recommendations. Preview sample and orphan Strategy Consultant node confirm this intent. Shipped PDF is generic executive format. |
| **Decision** | Add **one section** to the PDF: *"Amazon Listing Önerileri"* (title, bullets, A+ suggestions). Extend existing Gemini output schema + template. **Do not** activate the orphan Strategy Consultant sub-pipeline. |
| **Alternatives rejected** | Full Strategy Consultant wiring · Second AI pass · New workflow architecture · Keep generic PDF only |
| **Why now** | Tests highest-value product hypothesis with ~1 day of workflow work. Separates "report nobody reads" from "report with wrong content." |
| **Success metric** | In Decision 2 follow-up, ≥60% of respondents rank Listing or Actions as top-2 most valuable section. |
| **Kill criteria** | If users rank Score or Executive Summary highest but won't pay → we're a consulting PDF, not a decision tool; acceptable for pilot, bad for platform story. If nobody opens PDF → skip listing work; pivot to Telegram-only text decisions (Decision 2 kill path). |

---

### Decision 5 — Remove Samplebrand from prompts; single tenant config field

| Field | Content |
|-------|---------|
| **Context** | Company Review: Samplebrand leakage prevents external sales. Prompts, mock data, and preview all reference Samplebrand. External pilots require neutral or customer-branded output. |
| **Decision** | Replace hardcoded "Samplebrand" in AI prompts with a **config variable** (`brand_context`, default empty or "the seller's brand"). Update mock data to use generic examples. Keep Samplebrand as first pilot tenant, not product identity. |
| **Alternatives rejected** | Full multi-tenant platform · White-label product · Ignore and stay internal tool forever |
| **Why now** | Unblocks Decision 3 (external pilots). ~2 hours of workflow + mock changes. |
| **Success metric** | 4 external pilot users complete a report without perceiving this as "Samplebrand's internal tool." |
| **Kill criteria** | N/A — low risk. If skipped, Decision 3 external recruitment fails on trust. |

---

## What We Deliberately Ignore (90 Days)

These are **rejected**, not deferred. Revisit only at 90-day review if success metrics hit.

### Architecture & Engineering (from System Review)

| # | Ignored | Reason |
|---|---------|--------|
| 1 | Intelligence Core (TypeScript extraction) | No compound loop proof |
| 2 | Report Store / database | Spreadsheet sufficient |
| 3 | Job queue / async processing | Concurrency evidence = 0 |
| 4 | Web↔n8n API integration fix | Telegram-first |
| 5 | Single-template refactor (inline HTML → file) | PDF format not validated |
| 6 | Pin n8n Docker image | Ops nicety, not learning |
| 7 | CI/CD pipeline | No tests to run |
| 8 | Observability stack (metrics, tracing) | <10 users |
| 9 | Production auth / rate limiting on webhook | Webhook not public channel |
| 10 | Full Docker Compose (web + backend) | Telegram-only |
| 11 | Remove orphan Strategy Consultant node | Harmless; not worth sprint time |
| 12 | ADR writing marathon | Decisions live here now |

### Product (from Product Review)

| # | Ignored | Reason |
|---|---------|--------|
| 13 | Web dashboard | PDF-download-and-close hypothesis untested |
| 14 | Recent Reports UI | Mock theater |
| 15 | Report history / re-download | No user asked |
| 16 | In-app intelligence display (web) | Telegram-first |
| 17 | Score-as-hero redesign | Test value first |
| 18 | Second delivery channel | Focus |
| 19 | Multi-language beyond Turkish | Wedge is TR Amazon sellers |
| 20 | Agency white-label | No paying agency |
| 21 | Gamification / leaderboards | Wrong incentives |
| 22 | Mobile app | Telegram is the app |
| 23 | Review citation / evidence links in PDF | Nice; not learning-critical |

### Company & Platform (from Company Review)

| # | Ignored | Reason |
|---|---------|--------|
| 24 | Second marketplace connector | Milestone trigger not met |
| 25 | Theme taxonomy infrastructure | Spreadsheet first |
| 26 | Category benchmarks product | Need 200+ reports |
| 27 | Knowledge graph | Premature |
| 28 | Cross-marketplace product graph | No second marketplace |
| 29 | SaaS subscription billing | Manual pilot first |
| 30 | Intelligence API product | No API customers |
| 31 | Enterprise tier (SSO, audit) | No enterprise buyer |
| 32 | Competitive intelligence module | Different product |
| 33 | Marketplace benchmark monetization | No benchmark data |
| 34 | Open-source connector SDK | No community |
| 35 | Patent / IP strategy | No defensible IP yet |
| 36 | Series A platform narrative | Need compound loop proof |
| 37 | Data flywheel infra | Flywheel not spinning manually yet |
| 38 | Outcome-calibrated ML | 5 spreadsheet rows ≠ ML |
| 39 | Network effect design doc | No network |
| 40 | Investor deck refresh | No metrics to show |

### Process & Org

| # | Ignored | Reason |
|---|---------|--------|
| 41 | Fourth analysis document | Analysis paralysis |
| 42 | Hiring | No revenue |
| 43 | Legal entity / pricing page | Manual pilot |
| 44 | Brand redesign | Portfolio name is fine |
| 45 | Competitor feature matrix | ChatGPT is the competitor |
| 46 | OKR framework | 5 decisions are enough |
| 47 | Sprint ceremonies | Team size = founders |
| 48 | User analytics (Mixpanel etc.) | Spreadsheet |
| 49 | NPS surveys | 5 users → talk to them |
| 50 | Documentation expansion | This doc is enough |

---

## Assumptions Under Test (90 Days)

| ID | Assumption | Test | Pass | Fail |
|----|------------|------|------|------|
| A1 | Sellers will use Telegram for this | Decision 1 metrics | ≥10 reports | <3 in 30 days |
| A2 | Reports drive action worth tracking | Decision 2 metrics | ≥30% response rate | 0% after 10 reports |
| A3 | Someone will pay non-zero price | Decision 3 metrics | ≥3/5 pay | 0/5 pay |
| A4 | Listing recs > generic exec summary | Decision 4 survey | Top-2 section | Score ranked #1, no payment |
| A5 | Outcome data can compound manually | Decision 2 cycles | 5 complete cycles | Nobody answers week-2 |
| A6 | External sellers exist beyond Samplebrand | Decision 3 recruitment | 4 externals onboarded | Can't find 4 in 60 days |

---

## 90-Day Timeline

```
Week 1–2   Activate Telegram bot · Decision 5 (prompt cleanup) · Decision 4 (listing section)
Week 2–4   Samplebrand internal dogfooding · Start Decision 2 spreadsheet · Recruit 4 pilots
Week 4–8   Paid pilot live · First outcome follow-ups · Weekly metric review
Week 8–12  Complete 5 outcome cycles · Payment tally · 90-day verdict
```

**Weekly ritual (30 min, non-negotiable):** Update spreadsheet metrics. No new features unless a Decision kill criteria fired.

---

## 90-Day Verdict Matrix

At day 90, exactly one path:

| Result | Verdict | Next phase |
|--------|---------|------------|
| A3 pass + A2 pass | **GO — Compound + Revenue** | Minimal Report Store · Theme logging · Keep Telegram · Consider Core extraction (M6 trigger approaching) |
| A3 pass + A2 fail | **GO — Revenue only** | Monetize Telegram · Inline actions · Defer compound infra |
| A3 fail + A2 pass | **PIVOT — Engagement without revenue** | Pricing/positioning wrong · Interview users · Try listing-first or consultant positioning |
| A3 fail + A2 fail | **KILL or PIVOT — Core thesis broken** | ChatGPT is good enough · Consider B2B agency model or shutdown |
| A1 fail | **CHANNEL fail** | Telegram wrong channel · Test web or WhatsApp · Do not build infra |

---

## What Compounds vs What We Ignore

| Compounds (if tests pass) | Ignored (even if tempting) |
|---------------------------|----------------------------|
| Outcome feedback rows in spreadsheet | Knowledge graph |
| Paid pilot relationships | SaaS platform |
| Listing-calibrated prompts | Intelligence Core |
| Telegram usage patterns | Second marketplace |
| "This action worked" anecdotes | Benchmark product |

> **Focus is a compound advantage.** Every ignored item is capacity returned to the five decisions.

---

## Decision Log Template

For any future decision during the 90-day window, use this format — no exceptions:

```
Context:
Decision:
Alternatives rejected:
Why now:
Success metric:
Kill criteria:
```

If it doesn't fit this template, don't do it until day 90.

---

## Sign-Off

| Role | Action |
|------|--------|
| CTO | Accept as 90-day experiment contract (revalidate at expiry) |
| Engineering | Execute Decisions 4, 5 only (workflow changes). Decision 1 requires activation, not new build. |
| Founder | Execute Decisions 1–3 (channel, human loops, sales) |
| Cursor / AI | No new reviews until 90-day verdict. Only decision-format outputs. |

---

## Commit Gate (90 Days)

Every commit until expiry must answer **yes** to at least one:

- Did we reach a user?
- Did we learn something?
- Did we validate an assumption?
- Did we falsify an assumption?

If none apply, the work probably does not belong in this 90-day plan.

---

*Phoenix Phase 1: Understand (System · Product · Company) — Complete.*  
*Phoenix Phase 2: Decide (this document) — Active until 18 October 2026.*  
*Phoenix Phase 3: Compound — Begins only if 90-day verdict is GO.*
