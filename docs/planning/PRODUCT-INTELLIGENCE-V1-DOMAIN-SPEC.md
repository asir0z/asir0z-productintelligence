# PORTFOLIO PRODUCT INTELLIGENCE — V1 DOMAIN & SYSTEM SPEC

> **Operator:** the maintainer
> **Project:** Product Intelligence
> **Phase:** Product/domain planning before implementation
> **Primary Interfaces:** CLI + Telegram
> **Web:** Frozen for now, not deleted
> **Runtime Principle:** Local/free-first; paid API usage later
> **First Tenant / Validation Environment:** Samplebrand
> **Core Principle:** Validate with the first tenant. Generalize with evidence.
> **UX Standard:** CLI/interactive-terminal sections below are governed by the canonical [`PORTFOLIO Terminal UX Standard`](../standards/PORTFOLIO-TERMINAL-UX-STANDARD.md), which applies across assistantapp, Researchhub, Product Intelligence, and future PORTFOLIO projects.
> **Ecosystem Architecture:** Cross-project boundaries (Researchhub, assistantapp, Example Stack, Project Pulse, etc.) are governed by the canonical [`PORTFOLIO Ecosystem Architecture Standard`](../standards/PORTFOLIO-ECOSYSTEM-ARCHITECTURE-STANDARD.md) — Product Intelligence's core must remain independently usable; all cross-project integrations are optional adapters, not hard dependencies.

---

# 0. Product Definition

Product Intelligence is not merely a report generator.

The target product is:

> A system that collects marketplace/product evidence, normalizes it across channels, analyzes it, explains what is happening, recommends what to do, and eventually learns whether those recommendations worked.

Current evolution:

```text
OLD

Marketplace URL
    ↓
AI analysis
    ↓
PDF report
```

Target:

```text
Marketplace evidence
        ↓
Canonical product/store model
        ↓
Historical state
        ↓
Findings
        ↓
Recommendations
        ↓
Human decisions/actions
        ↓
Outcomes
        ↓
Future intelligence
```

The product should ultimately answer:

```text
What is happening?
Why is it happening?
How confident are we?
What should we do?
Did the previous action work?
```

---

# 1. Current Existing Foundation

The current repository already contains useful infrastructure and product pieces.

Existing components include:

* n8n orchestration
* reusable/sub-workflow architecture
* Gotenberg HTML → PDF generation
* Telegram PDF/report delivery
* cross-platform workflow management scripts
* workflow export
* workflow backup
* workflow save-to-Git tooling
* Windows management scripts
* macOS/Linux management scripts
* Next.js Product Intelligence dashboard
* report templates
* mock/demo frontend mode
* Git-safe workflow export conventions

Do not rebuild existing working components merely because the product architecture is evolving.

---

# 2. V1 Product Scope

V1 should operate primarily through:

```text
CLI
+
Telegram
```

The web application remains in the repository but is not a current development priority.

Do not spend meaningful implementation time on:

* dashboard design
* frontend polish
* complex web navigation
* SaaS onboarding UI
* mobile app

until the product core has been validated.

---

# 3. Marketplace Scope

Initial marketplace/channel targets:

* Amazon
* Etsy
* Trendyol
* Hepsiburada
* Shopier

The architecture must allow additional marketplaces later without changing the core domain model.

Do not hardcode the product around Amazon.

---

# 4. Multi-Channel Store Model

A business/store may operate on multiple marketplace platforms simultaneously.

Example:

```text
Tenant
└── Samplebrand
    │
    ├── Amazon account
    │   └── listings
    │
    ├── Etsy shop
    │   └── listings
    │
    ├── Trendyol account
    │   └── listings
    │
    ├── Hepsiburada account
    │   └── listings
    │
    └── Shopier account
        └── listings
```

The system must support:

* analysis of one listing
* analysis of one marketplace account
* analysis of one canonical product across marketplaces
* analysis of the entire store/brand across marketplaces

---

# 5. Core Entity Model

Use the following conceptual hierarchy:

```text
Tenant
  ↓
Store / Brand
  ↓
Channel Account
  ↓
Listing
  ↓
Canonical Product
```

## Tenant

Represents the customer/business boundary.

Example:

`Samplebrand`

Do not make Samplebrand the product identity.

---

## Store / Brand

Represents the commercial brand/store being analyzed.

One tenant may eventually own multiple stores/brands.

---

## Channel Account

Represents the store's presence on a specific platform.

Examples:

```text
Samplebrand / Amazon US
Samplebrand / Etsy
Samplebrand / Trendyol
Samplebrand / Hepsiburada
Samplebrand / Shopier
```

A channel account owns platform-specific listings and metadata.

---

## Listing

Represents one marketplace-specific representation of a product.

Examples:

```text
Amazon ASIN
Etsy listing ID
Trendyol content/product ID
Hepsiburada listing/SKU
Shopier product ID
```

A listing has platform-specific:

* title
* description
* price
* currency
* images
* rating
* review count
* reviews
* seller/store metadata
* availability
* variants
* category
* marketplace signals
* captured timestamp

Not every marketplace exposes every field.

Unavailable data must remain:

```text
UNKNOWN
```

Never fabricate missing marketplace data.

---

## Canonical Product

Represents the real conceptual/commercial product independent of marketplace.

Example:

```text
Canonical Product:
Samplebrand Ceramic Mug #17

Listings:
├── Amazon ASIN B0...
├── Etsy listing ...
├── Trendyol ...
├── Hepsiburada ...
└── Shopier ...
```

This distinction is mandatory.

Do not model:

```text
Amazon listing == product
```

The same canonical product may have multiple listings across channels.

---

# 6. Product Matching

The system must eventually determine whether listings from different platforms represent the same canonical product.

Initial matching may use:

* explicit manual mapping
* SKU
* seller SKU
* title similarity
* brand
* variant information
* images
* dimensions
* identifiers
* operator confirmation

V1 should prefer reliable/manual confirmation over aggressive AI auto-linking.

False product merges are worse than unresolved mappings.

---

# 7. Marketplace Connector Interface

Core logic must not know marketplace-specific implementation details.

Conceptual connector contract:

```text
MarketplaceConnector

identify_store()
list_listings()
get_listing()
get_reviews()
get_price()
get_metrics()
get_variants()
capture_snapshot()
normalize()
capabilities()
```

Implementations:

```text
AmazonConnector
EtsyConnector
TrendyolConnector
HepsiburadaConnector
ShopierConnector
```

Each connector declares its capabilities.

Example:

```text
Amazon
  listings      YES
  reviews       YES
  pricing       YES
  analytics     DEPENDS

Marketplace X
  listings      YES
  reviews       NO
  analytics     NO
```

Core code must tolerate missing capabilities.

---

# 8. Evidence Model

The fundamental input to Product Intelligence is not "AI text."

It is evidence.

Every useful observation should ultimately be traceable to evidence.

Conceptual entity:

```text
Evidence
```

Possible fields:

```text
id
tenant_id
store_id
canonical_product_id
listing_id
platform
evidence_type
source
source_reference
captured_at
raw_value
normalized_value
metadata
sensitivity
```

Evidence types may include:

* listing metadata
* price
* rating
* review
* review count
* inventory signal
* sales signal
* category/rank signal
* competitor listing
* historical snapshot
* merchant-provided data

---

# 9. Intelligence Chain

Use the following conceptual distinction:

```text
Evidence
   ↓
Finding
   ↓
Recommendation
   ↓
Decision
   ↓
Action
   ↓
Outcome
```

Do not merge these concepts into one generic "AI response."

---

## Finding

A finding is an evidence-backed interpretation.

Examples:

* durability complaints increased
* Etsy price is materially higher than Amazon
* a competitor dominates a specific value proposition
* product rating is stable but review velocity is weakening
* multiple marketplaces use inconsistent positioning

A finding should contain:

```text
claim
evidence references
confidence
scope
timestamp
method
```

---

## Recommendation

A recommendation answers:

> What should the operator/business do about the finding?

Examples:

* change title/positioning
* revise product photography
* investigate packaging
* adjust marketplace pricing
* prioritize a specific product variant
* review quality-control issue
* test a new positioning message

Recommendation should include:

```text
recommended action
reason
supporting findings
priority
confidence
expected impact
measurement suggestion
```

---

## Decision

Records what the human/business decided.

Possible states:

```text
accepted
rejected
deferred
modified
unknown
```

The system should not assume recommendation = action.

---

## Outcome

Records what happened after action.

Examples:

* conversion increased
* rating improved
* complaint frequency declined
* no measurable change
* result unknown

This enables future learning.

---

# 10. Intelligence Modules

Do not create separate microservices for these.

Treat them as logical modules initially.

Possible modules:

```text
Customer Intelligence
Competitive Intelligence
Positioning Intelligence
Pricing Intelligence
Product Opportunity Intelligence
Risk Intelligence
Action Intelligence
```

## Customer Intelligence

Questions:

* What do customers repeatedly like?
* What do they repeatedly dislike?
* Which complaint themes are growing?
* What unmet needs appear?

---

## Competitive Intelligence

Questions:

* Who are the relevant competitors?
* What do competitors do better/worse?
* How does pricing differ?
* What differentiation exists?

---

## Positioning Intelligence

Questions:

* How is the product positioned across channels?
* Is the message consistent?
* Does marketplace presentation match customer value?

---

## Pricing Intelligence

Questions:

* Are channel prices internally consistent?
* Are competitors cheaper/more expensive?
* Is price aligned with perceived value?

---

## Product Opportunity Intelligence

Questions:

* Which feature/product improvements are repeatedly supported by evidence?
* Which variants/categories show opportunity?
* Which complaints represent product-development opportunities?

---

## Risk Intelligence

Questions:

* What complaints may become material?
* Are there expectation mismatches?
* Is positioning creating return/quality risk?
* Is marketplace dependence excessive?

---

## Action Intelligence

The final synthesis:

> What are the highest-value actions right now?

Prefer a small ranked list over endless recommendations.

---

# 11. Store-Level Intelligence

The system must support analysis beyond one product.

Example command:

```text
Analyze Samplebrand
```

Store-level analysis may include:

* portfolio health
* channel differences
* product ranking
* cross-channel price inconsistency
* customer complaint clusters
* marketplace-specific strengths/weaknesses
* concentration risk
* products needing attention
* products performing consistently well
* listing consistency
* opportunity prioritization

Store-level intelligence should aggregate canonical products and channel evidence rather than simply concatenating individual reports.

---

# 12. Historical Snapshots

V1 data model should support repeated captures.

Conceptual:

```text
Listing
   ↓
Snapshot t1
Snapshot t2
Snapshot t3
```

This enables future questions such as:

* What changed since last week?
* Is rating improving?
* Did price change?
* Did competitors change?
* Did our recommendation improve the result?

Do not require sophisticated time-series infrastructure initially.

SQLite timestamps/snapshots are enough.

---

# 13. Storage

Initial canonical storage:

```text
SQLite
```

Reasons:

* local
* free
* simple
* portable
* easy backup
* ideal for CLI
* sufficient for early single/few-tenant use
* allows rapid domain schema iteration

Do not introduce Postgres until concurrency/deployment requirements justify it.

Initial conceptual tables:

```text
tenants
stores
channel_accounts
canonical_products
listings
product_listing_map
snapshots
reviews
competitors
evidence
findings
recommendations
decisions
outcomes
sync_runs
```

Schema may evolve based on evidence.

---

# 14. AI / Cost Architecture

Current development goal:

```text
$0 or near-$0 AI cost
```

Paid OpenAI/Anthropic/API usage should NOT be the default development path.

Use provider abstraction.

Conceptual:

```text
Intelligence Engine
       │
       ├── Deterministic / Local Analysis
       │
       └── LLM Provider
             ├── Local model
             ├── Gemini free-tier where appropriate
             └── Paid provider later
```

---

# 15. Deterministic First

Do not use an LLM for calculations or comparisons that normal code can perform.

Examples to keep deterministic:

* price deltas
* price normalization
* rating differences
* review-count differences
* product/listing mapping metadata
* historical deltas
* ranking
* basic anomaly detection
* marketplace coverage
* missing fields
* duplicate detection
* confidence arithmetic where rule-based

LLMs should be used primarily for:

* review theme extraction
* review summarization
* qualitative synthesis
* competitor positioning interpretation
* recommendation language
* natural-language Q&A

This principle remains valid even after paid models are introduced.

---

# 16. Sensitive Data Routing

Create a data sensitivity distinction.

Conceptually:

```text
PUBLIC
BUSINESS-INTERNAL
PERSONAL / PII
SECRET
```

Initial routing policy:

```text
PUBLIC marketplace data
    → deterministic/local first
    → free external LLM allowed where configured

BUSINESS-INTERNAL
    → deterministic/local preferred
    → external free-tier model disabled by default

PII
    → local processing only unless explicitly approved

SECRET
    → never sent to LLM
```

Do not leak:

* credentials
* marketplace tokens
* internal margins
* customer PII
* private sales data

to free external model tiers by default.

---

# 17. CLI — Primary Operator Interface

> Governed by the [PORTFOLIO Terminal UX Standard](../standards/PORTFOLIO-TERMINAL-UX-STANDARD.md) (§39, §48). "CLI" here means a human-first interactive terminal application (`pi`) plus a secondary machine-oriented command/JSON interface — not a flag-and-subcommand utility to memorize.

Product Intelligence should own its domain CLI.

Canonical command:

```text
pi
```

Possible V1 command structure:

```bash
pi status

pi stores list
pi store show samplebrand

pi channels list samplebrand
pi channels sync samplebrand

pi products list samplebrand
pi product show <id>
pi product inspect <id>
pi product compare <id>

pi listing inspect amazon <id>
pi listing inspect etsy <id>
pi listing inspect trendyol <id>

pi insights samplebrand
pi recommendations samplebrand

pi report product <id>
pi report store samplebrand

pi ask "Samplebrand'ın şu an en büyük üç problemi ne?"
```

Do not finalize command naming before implementation constraints are inspected, but preserve the ownership principle:

> Product/domain operations belong to `pi`.

---

# 18. Telegram — Primary Human Interface

Telegram should be a first-class interface, not merely PDF transport.

Initial capabilities may include:

```text
/status
/stores
/products
/sync
/report
/insights
/recommendations
```

More importantly, natural-language queries should eventually work.

Examples:

```text
Samplebrand'ın en zayıf üç ürünü ne?

Amazon ile Etsy arasında en büyük fark ne?

Son senkronizasyondan beri ne değişti?

Hangi ürüne önce müdahale etmeliyim?

Bu ürünün en büyük müşteri problemi nedir?
```

Role:

```text
Telegram
→ ask
→ notify
→ alert
→ request action
→ receive report

CLI
→ operate
→ inspect
→ debug
→ automate
→ administer
```

---

# 19. Web

Existing Next.js dashboard:

```text
KEEP
FREEZE
DO NOT DELETE
```

Current priority:

LOW.

Do not spend meaningful effort integrating or redesigning it until:

* domain model stabilizes
* CLI works
* Telegram works
* marketplace connectors work
* intelligence pipeline is useful

Later:

```text
Web
→ portfolio
→ history
→ comparisons
→ evidence browser
→ charts
→ admin/settings
```

---

# 20. n8n Role

Keep the existing n8n foundation.

But prevent domain logic from becoming permanently trapped inside workflow JSON.

Target separation:

```text
n8n
→ orchestration

Product Intelligence Core
→ domain model
→ storage
→ connector abstraction
→ intelligence logic
```

Possible flow:

```text
Telegram
   ↓
n8n
   ↓
Product Intelligence Core / CLI / local API
   ↓
connectors
   ↓
SQLite
   ↓
intelligence engine
   ↓
result
   ↓
n8n
   ↓
Telegram / PDF
```

n8n may remain extremely useful.

It must not become the only place where product logic exists.

---

# 21. Gotenberg / Reports

Keep existing Gotenberg infrastructure.

Reports remain a product output, not the product core.

Desired principle:

```text
Canonical intelligence data
        ↓
multiple presentations
        ├── CLI
        ├── Telegram
        ├── PDF
        └── Web later
```

Do not make PDF generation responsible for domain logic.

---

# 22. assistantapp Integration

assistantapp owns operator convenience and cross-platform environment management.

It does NOT own Product Intelligence domain operations.

Desired boundary:

```text
pi
→ Product Intelligence domain CLI

so
→ environment/operator layer
```

Potential assistantapp integrations:

```bash
so status productintelligence
so doctor productintelligence
so logs productintelligence
so open productintelligence
```

Potential passthrough is acceptable later:

```bash
so pi status
```

but canonical product commands remain under:

`pi`

assistantapp may check:

* repo present
* runtime reachable
* CLI installed
* environment healthy
* required services available

It should not implement:

* product analysis
* marketplace sync
* recommendations
* store intelligence

---

# 23. Example Stack Integration

Boundary:

```text
Product Intelligence
→ WHAT the product does

Example Stack
→ HOW production stays alive
```

Example Stack should eventually own operational concerns such as:

* production deployment
* n8n runtime
* Gotenberg runtime
* Telegram bot runtime
* scheduled jobs
* persistent database deployment
* backup
* restore
* logs
* monitoring
* health checks
* production secret distribution
* incident/recovery procedures

Product Intelligence may define:

* dev Docker Compose
* configuration schema
* migrations
* health endpoints
* runtime requirements

Production-specific server state belongs to Example Stack.

---

# 24. Researchhub Integration

Product Intelligence must NOT depend on Researchhub for normal operation.

Researchhub integration should remain optional and knowledge-oriented.

Potential Product Intelligence → Researchhub exports:

* experiments
* prompt evaluations
* failed approaches
* model comparisons
* research questions
* reusable analytical methods
* generalized marketplace insights
* evaluation datasets

Potential Researchhub → Product Intelligence use:

* evaluated mental models
* researched analytical methods
* reusable reasoning frameworks

Do NOT send Product Intelligence runtime state into Researchhub.

Researchhub should NOT become storage for:

* listings
* reviews
* marketplace credentials
* orders
* private tenant databases
* sync state
* operational logs

Boundary:

```text
Product Intelligence
    → business/product data + runtime intelligence

Researchhub
    → reusable knowledge + learning + research history
```

---

# 25. Samplebrand Role

Samplebrand is:

```text
FIRST VALIDATION TENANT
```

Samplebrand is NOT:

```text
PRODUCT IDENTITY
DOMAIN ONTOLOGY
PERMANENT HARDCODED ARCHITECTURE
```

Use Samplebrand to learn:

* what evidence matters
* which recommendations are useful
* which outputs are actually used
* which marketplace integrations matter
* which features have real value

Generalize only after evidence.

---

# 26. Initial V1 Goal

The first useful end-to-end V1 should allow something close to:

```text
1. Configure Samplebrand
2. Attach one or more marketplace accounts/listings
3. Sync marketplace evidence
4. Normalize listings into canonical products
5. Store snapshots in SQLite
6. Produce deterministic comparisons
7. Run local/free qualitative intelligence where useful
8. Generate findings
9. Generate ranked recommendations
10. Inspect from CLI
11. Ask/report through Telegram
12. Produce PDF on demand
```

No web dependency.

---

# 27. V1 Success Questions

Before calling V1 useful, answer:

1. Can one store have several marketplace accounts?
2. Can the same product exist on several marketplaces?
3. Can the system understand those listings as one canonical product?
4. Can it analyze one listing?
5. Can it analyze one product cross-channel?
6. Can it analyze the entire store?
7. Can every major finding point to evidence?
8. Can recommendations be separated from findings?
9. Can missing marketplace data remain explicitly unknown?
10. Can the system operate without paid LLM API usage?
11. Can the CLI operate the system?
12. Can Telegram query/use the system?
13. Can data be backed up/recovered simply?
14. Can n8n be replaced later without losing the core product?

If these are YES, the first foundation is strong.

---

# 28. Explicit Non-Goals for V1

Do NOT build yet:

* complex SaaS multi-tenancy
* billing
* polished web dashboard
* mobile app
* microservices
* Kafka
* distributed event architecture
* vector DB by default
* autonomous pricing
* autonomous marketplace mutations
* large agent swarms
* multi-agent architecture merely because AI is involved
* dozens of marketplaces
* heavy Kubernetes infrastructure
* enterprise RBAC
* elaborate data warehouse

These require future evidence.

---

# 29. Future Learning Loop

Design storage so this becomes possible later:

```text
Evidence
  ↓
Finding
  ↓
Recommendation
  ↓
Human Decision
  ↓
Action
  ↓
Outcome
  ↓
Recommendation Evaluation
  ↓
Future Intelligence
```

This is a key long-term differentiator.

The system should eventually learn:

```text
Which recommendations actually create value?
```

Do not attempt full autonomous learning in V1.

Just ensure decisions/outcomes can be recorded.

---

# 30. Architecture Summary

Target V1:

```text
                    Telegram
                       │
                       ▼
                      n8n
                       │
        ┌──────────────┴──────────────┐
        │                             │
       CLI                         Reports
       `pi`                        Gotenberg
        │
        └──────── Product Intelligence Core
                          │
             ┌────────────┼─────────────┐
             │            │             │
         Connectors     SQLite     Intelligence
             │                          │
    ┌────────┼────────┐          ┌──────┴──────┐
    │        │        │          │             │
 Amazon    Etsy   Trendyol   deterministic    LLM
    │        │        │                       │
Hepsiburada Shopier   ...                local/free
```

External integration:

```text
assistantapp
→ operator UX / health / convenience

Example Stack
→ production runtime / recovery / observability

Researchhub
→ optional learning / research / reusable knowledge
```

---

# 31. Immediate Planning Questions

Before implementation, resolve these carefully:

## A. Store / Channel / Product Model

Exact semantics of:

```text
Tenant
Store
Channel Account
Listing
Canonical Product
```

Especially:

> How do we map five marketplace listings to one real product?

---

## B. Evidence Model

Determine:

* evidence types
* source references
* provenance
* timestamps
* raw vs normalized values
* confidence
* sensitivity

---

## C. Intelligence Model

Define exact distinction between:

```text
Observation
Finding
Recommendation
Decision
Outcome
```

Avoid ambiguous generic AI output.

---

## D. Store-Level Analysis

Define what:

```text
pi insights samplebrand
```

actually computes.

Avoid vague "analyze everything" behavior.

---

## E. Free AI Routing

Determine:

* which analysis is deterministic
* which requires an LLM
* which can run locally
* which public data may use Gemini/free providers
* which private business data must remain local

---

# 32. Next Phase

Do NOT immediately implement the entire architecture.

Next phase should be:

```text
PRODUCT INTELLIGENCE V1 DOMAIN SPECIFICATION
```

Specifically produce:

1. entity definitions
2. entity relationships
3. SQLite schema draft
4. evidence taxonomy
5. finding/recommendation schema
6. marketplace connector contract
7. CLI command tree
8. Telegram interaction model
9. LLM routing policy
10. boundaries with Researchhub / assistantapp / Example Stack

Only after this specification is reviewed should implementation begin.

---

# Final Principle

Do not ask:

> How can we add more AI?

Ask:

> What business decision are we trying to improve, what evidence supports it, and what is the cheapest reliable mechanism for producing useful intelligence?

Product Intelligence should become:

```text
evidence
→ understanding
→ decision
→ measurable outcome
```

not:

```text
data
→ LLM
→ pretty PDF
```
