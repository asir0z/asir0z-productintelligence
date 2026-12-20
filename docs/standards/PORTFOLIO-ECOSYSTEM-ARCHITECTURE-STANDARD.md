# PORTFOLIO ECOSYSTEM ARCHITECTURE, INTEROPERABILITY & TERMINAL UX DIRECTIVE

> **Owner:** PORTFOLIO ecosystem
> **Scope:** Researchhub, assistantapp, Example Stack, Product Intelligence, Project Pulse, Pentest, Web, communityapp, and future PORTFOLIO projects
> **Mode:** Architecture / planning / documentation first
> **Objective:** Mature projects individually while building a coherent, interoperable ecosystem
> **Core Principle:** Communicate deeply. Depend lightly.
> **UX Principle:** Human-first terminal software, deterministic underneath, AI optional. See [`PORTFOLIO-TERMINAL-UX-STANDARD.md`](./PORTFOLIO-TERMINAL-UX-STANDARD.md) (unchanged, canonical, referenced not duplicated below).
> **Implementation Principle:** Generalize with evidence. Do not build infrastructure merely because it might become useful.
> **Current Priority:** Establish canonical ecosystem boundaries before Product Intelligence V1 implementation expands.

---

# 0. Mission

PORTFOLIO is evolving from a collection of individual projects into an ecosystem.

This must NOT result in:

- a giant monolith
- circular dependencies
- duplicated infrastructure everywhere
- projects reading each other's internal databases
- shared frameworks created before real repetition exists
- one central service whose failure disables everything
- AI becoming required for deterministic operations
- every project inventing its own UX, health model, terminology, and integration patterns
- future growth becoming impossible to reason about

The target is a federated ecosystem:

```text
                  PORTFOLIO ECOSYSTEM

                shared conventions
                shared contracts
                shared vocabulary
                optional integrations
                       │
        ┌──────────────┼───────────────┐
        │              │               │
 assistantapp      Researchhub        Example Stack
 operator layer   knowledge layer   runtime layer
        │              │               │
        ├──────────────┼───────────────┤
        │              │               │
 Product          Project Pulse    Pentest
 Intelligence
        │
        ├──────────── Web
        │
        └──────────── communityapp

              + future projects
```

The projects should know how to cooperate.

They should not require each other for their fundamental purpose.

Canonical principle:

> Integration is not dependency.

---

# 1. Two Levels of Maturity

PORTFOLIO maturity must be evaluated at two separate levels.

## Project maturity

Question:

> Is this project internally coherent, usable, recoverable, understandable, and capable of performing its core purpose independently?

Examples:

* Researchhub should remain useful without assistantapp.
* Product Intelligence should remain useful without Researchhub.
* assistantapp should remain useful if Product Intelligence is absent.
* communityapp should not require Project Pulse to function.
* Pentest should retain its own domain capability without depending on unrelated projects.

---

## Ecosystem maturity

Question:

> Does this project cooperate cleanly with the rest of PORTFOLIO without creating dangerous coupling?

Examples:

* exposes structured health/status
* follows common UX conventions
* provides stable machine interfaces
* communicates through contracts
* declares optional integrations
* degrades gracefully
* does not inspect another project's internals
* does not duplicate capabilities already owned elsewhere without reason

A project can therefore be:

```text
PROJECT MATURITY      HIGH
ECOSYSTEM MATURITY    LOW
```

or vice versa.

Both dimensions matter.

---

# 2. Six Canonical Ecosystem Rules

All PORTFOLIO projects should follow these rules unless a documented exception exists.

```text
1. Core independently usable.
2. Integrations optional.
3. Communicate through contracts, not internals.
4. Shared conventions before shared frameworks.
5. One owner for every responsibility.
6. Graceful degradation when another project is offline.
```

These are architecture constraints, not suggestions.

---

# 3. Core Independently Usable

Every project must retain its core capability locally within its own domain boundary.

Examples:

```text
Product Intelligence
→ marketplace/business intelligence

Researchhub
→ knowledge/research/learning

assistantapp
→ operator/system experience

Example Stack
→ infrastructure/runtime/recovery

Project Pulse
→ ecosystem/project-state intelligence

Pentest
→ security testing/research/tooling

communityapp
→ its own application/game/community domain

Web
→ web-facing experiences
```

Do not move domain logic into another project merely because integration is convenient.

Example:

BAD:

```text
Product Intelligence requires Researchhub
to calculate basic product metrics.
```

GOOD:

```text
Product Intelligence calculates metrics itself.

Researchhub may optionally help interpret,
research, or preserve reusable knowledge.
```

---

# 4. Integrations Are Optional

Cross-project integration should normally be implemented as optional adapters.

Conceptually:

```text
Project A Core
    │
    ├── Adapter → Project B
    └── Adapter → Project C
```

If Project B disappears:

```text
Project A Core
→ still works
```

Only Project B-specific enhancement should disappear.

Example:

```text
Product Intelligence
        │
        ├── core analysis
        ├── SQLite
        ├── marketplace connectors
        ├── CLI/TUI
        │
        ├── optional Researchhub adapter
        ├── optional assistantapp adapter
        └── optional Example Stack deployment integration
```

---

# 5. Communicate Through Contracts, Not Internals

No PORTFOLIO project should casually reach into another project's implementation internals.

BAD:

```text
pi directly opens:

~/Projects/portfolio-researchhub/data/researchhub.db
```

BAD:

```text
Pulse parses arbitrary internal files
inside every repository.
```

BAD:

```text
assistantapp depends on private Python
classes inside Product Intelligence.
```

Prefer:

```text
ctx status --json

ctx export ...

pi status --json

pi inspect ... --json

so status --json
```

or later:

```text
local API
structured IPC
versioned schema
capability contract
```

Internal schemas must be allowed to evolve without breaking the ecosystem.

---

# 6. Public Interface vs Internal Implementation

Every mature project should conceptually distinguish:

```text
INTERNAL

implementation
storage
private modules
database schema
internal files

        ↓

PUBLIC PROJECT CONTRACT

capabilities
machine operations
health
status
version
exports
events
integration points
```

Other projects consume the public contract.

They do not consume internals.

---

# 7. Shared Conventions Before Shared Frameworks

When multiple projects solve similar problems, first standardize behavior.

Do NOT immediately create:

```text
portfolio-common
portfolio-core
portfolio-shared
portfolio-terminal-ui
portfolio-sdk
```

because duplication might someday occur.

Instead:

```text
observe repetition
      ↓
document convention
      ↓
implement independently where appropriate
      ↓
observe real duplication
      ↓
extract only proven common capability
```

Canonical principle:

> Standardize semantics before sharing code.

---

# 8. Shared Vocabulary

Where concepts genuinely overlap, use similar vocabulary.

Potential ecosystem vocabulary:

```text
status
health
doctor
version
config
sync
backup
restore
evidence
report
verify
capabilities
connections
jobs
history
```

These words should have broadly consistent meanings.

Example:

```text
status
→ current summarized state

health
→ whether required components are functioning

doctor
→ diagnostic inspection

verify
→ independently validate expected state

backup
→ create recoverable copy

restore
→ recover from backup
```

Do not force identical commands where domain semantics differ.

Consistency should reduce cognitive load, not create artificial uniformity.

---

# 9. Responsibility Ownership

Every important responsibility should have one canonical owner.

Current conceptual ownership:

```text
assistantapp
→ operator experience
→ system/project inspection
→ cross-machine convenience
→ ecosystem operational cockpit

Researchhub
→ reusable knowledge
→ research
→ learning
→ evidence/reasoning artifacts
→ optional local conversational intelligence

Example Stack
→ infrastructure
→ production runtime
→ deployment
→ backup/recovery
→ observability foundations
→ operational runbooks

Product Intelligence
→ marketplace evidence
→ product/store intelligence
→ findings
→ recommendations
→ business outcomes

Project Pulse
→ project/ecosystem state
→ progress visibility
→ cross-project metadata
→ meta-observability

Pentest
→ security testing/research domain

communityapp
→ communityapp domain/application logic

Web
→ web-facing product/interface responsibilities
```

If ownership becomes ambiguous, stop and resolve the boundary before adding more code.

---

# 10. Project Pulse Role

Project Pulse should become increasingly valuable as the ecosystem grows.

Its purpose should NOT be:

> centrally control every project.

Its purpose should be closer to:

> understand the state of the ecosystem.

Potential metadata:

```text
project
version
health
status
current focus
last verified
open decisions
known debt
capabilities
integrations
runtime locations
deployment state
```

Conceptually:

```text
             Project Pulse

Researchhub ───────────┐
assistantapp ───┤
Example Stack ───────┤
PI ───────────────┤
Pentest ──────────┤
Web ──────────────┤
communityapp ───┘

        ↓

ecosystem-level visibility
```

Pulse should consume public project contracts where possible.

It should not become required for project operation.

If Pulse is offline:

```text
every project continues working
```

Only ecosystem-wide visibility is reduced.

---

# 11. assistantapp Role

assistantapp is the human/operator layer across the ecosystem.

It may understand:

* machines
* repositories
* project health
* runtimes
* backups
* networking
* deployments
* diagnostics
* integration status

But it should not absorb domain logic.

Examples:

GOOD:

```text
so
→ Product Intelligence healthy?
→ Researchhub reachable?
→ Ubuntu runtime healthy?
→ project repo clean?
```

BAD:

```text
so
→ implement marketplace review analysis
```

That belongs to Product Intelligence.

---

# 12. Example Stack Role

Example Stack owns production/infrastructure truth.

Conceptual boundary:

```text
Application Project
→ WHAT it does

Example Stack
→ HOW production stays alive
```

Examples:

```text
Product Intelligence
→ marketplace intelligence

Example Stack
→ production PI runtime
→ deployment
→ backups
→ restore
→ monitoring
```

Similarly:

```text
communityapp
→ domain/application

Example Stack
→ infrastructure/runtime
```

Applications may include local development infrastructure.

Production operational truth should remain clearly owned.

---

# 13. Researchhub Role

Researchhub is the reusable knowledge/research/learning layer.

It may receive useful knowledge from other projects.

Example:

```text
Product Intelligence experiment
        ↓
generalizable insight discovered
        ↓
optional Researchhub export
```

Researchhub should NOT become the runtime database for every PORTFOLIO project.

Do not store ordinary operational state there merely because Researchhub is a knowledge system.

Examples that may belong in Researchhub:

* reusable research
* model evaluations
* failed approaches
* conceptual frameworks
* lessons learned
* experiments
* generalized insights
* durable evidence/reasoning artifacts

Examples that should normally remain elsewhere:

* Product Intelligence listings
* live marketplace credentials
* runtime logs
* orders
* project-local databases
* deployment secrets
* ordinary sync state

---

# 14. Optional Local Researchhub LLM

The Ubuntu-hosted Researchhub LLM may eventually become a shared conversational intelligence layer.

Conceptually:

```text
             PORTFOLIO Applications

        so       ctx       pi      pulse
         │        │         │        │
         └────────┴────┬────┴────────┘
                      │
              conversational layer
                      │
               Local Researchhub LLM
                      │
                 Ubuntu runtime
```

Potential uses:

* natural-language interpretation
* explanation
* synthesis
* contextual search
* tool selection
* cross-project questions
* research assistance

But:

```text
Researchhub LLM offline
        ↓
core ecosystem remains functional
```

AI is an enhancement.

It is not the operating system.

---

# 15. AI Boundary

Do not use AI where normal software is better.

BAD:

```text
Ask LLM:
"What projects exist?"
```

when a deterministic project registry can answer instantly.

GOOD:

```text
deterministic registry
        ↓
project state

optional LLM
        ↓
"Explain which projects currently need attention and why."
```

Preferred architecture:

```text
User
 ↓
Terminal Application
 ↓
Structured Domain Operation
 ↓
Deterministic Result
 ↓
Optional LLM Interpretation
```

For conversational actions:

```text
User language
 ↓
LLM intent interpretation
 ↓
structured tool request
 ↓
deterministic project operation
 ↓
result/evidence
 ↓
LLM explanation
```

---

# 16. Graceful Degradation

Cross-project failures must be explicit and survivable.

Example:

```text
Product Intelligence

Core                    ✓ Healthy
Marketplace connectors  ✓ Healthy
SQLite                   ✓ Healthy
Researchhub integration       ○ Offline
Local AI                 ○ Offline

Product Intelligence remains operational.
Conversational features are unavailable.
```

Never hide degraded state.

Never turn an optional integration into an accidental hard dependency.

---

# 17. Capability Discovery

As the ecosystem matures, projects may expose a small machine-readable capability description.

Do not overengineer this immediately.

Conceptual future example:

```yaml
project: productintelligence
contract_version: 1

interfaces:
  interactive: pi
  machine: pi --json

capabilities:
  - store.inspect
  - store.analyze
  - listing.inspect
  - marketplace.sync
  - report.generate

health:
  command: pi status --json

integrations:
  researchhub:
    required: false
  assistantapp:
    required: false
  stack:
    required: false
```

This could later support:

* assistantapp discovery
* Project Pulse
* Researchhub LLM tool discovery
* automation
* diagnostics

Do not create a complex registry service until evidence requires one.

---

# 18. Integration Direction

Integrations should have explicit direction.

Example:

```text
Product Intelligence → Researchhub
```

means:

> Product Intelligence can export reusable knowledge to Researchhub.

It does NOT automatically mean:

```text
Researchhub → Product Intelligence internals
```

Document:

```text
producer
consumer
data type
contract
required/optional
failure behavior
```

for important integrations.

---

# 19. Cross-Project Data Rule

Before transferring data between projects, classify it.

Questions:

```text
Who owns this data?

Why does the other project need it?

Is this raw operational state or reusable knowledge?

Can a summarized/exported representation work instead?

Is the integration required or optional?

What happens if the consumer is offline?
```

Prefer minimal information exchange.

Do not synchronize entire databases merely because it is technically possible.

---

# 20. No Circular Hard Dependencies

Avoid:

```text
A requires B
B requires C
C requires A
```

especially at runtime.

If circular collaboration appears useful, introduce a contract or optional integration rather than hard runtime coupling.

A useful ecosystem graph should remain understandable.

---

# 21. Repository Independence

Each major project should retain:

* its own repository
* clear purpose
* README
* domain architecture
* lifecycle
* tests where appropriate
* recovery path
* machine interface where appropriate
* independent local development path

Do not merge repositories solely for integration convenience.

---

# 22. Cross-Project Changes

When one project requires a change in another project:

1. identify the contract required
2. identify canonical owner
3. make the smallest necessary change
4. validate both projects independently
5. validate the integration
6. document the boundary

Do not casually edit several repositories during one task without making ownership clear.

---

# 23. Ecosystem Architecture Must Remain Legible

As Pentest, Web, communityapp, Project Pulse, Product Intelligence, Researchhub, assistantapp, and Example Stack evolve, architecture must remain understandable by inspection.

Avoid a future where:

```text
nobody knows

which project owns what
which project calls what
which database is canonical
which machine is authoritative
which interface is public
which integration is optional
```

Architecture documentation should answer those questions.

---

# 24. PORTFOLIO Terminal UX Standard

The existing:

```text
PORTFOLIO-TERMINAL-UX-STANDARD.md
```

remains canonical.

Do NOT replace or weaken it.

Its core principle remains:

> Human-first interactive terminal applications, machine-friendly automation underneath, AI optional.

Current conceptual terminal applications:

```text
so
→ assistantapp cockpit

ctx
→ Researchhub cockpit

pi
→ Product Intelligence cockpit
```

Future projects may expose their own terminal applications when useful.

---

# 25. CLI Means Interactive Terminal Application

Unless explicitly stated otherwise, "CLI" in PORTFOLIO documentation means:

```text
PRIMARY

human-first interactive terminal application

+

SECONDARY

machine-oriented commands / JSON / automation interface
```

It does NOT mean:

```text
memorize dozens of flags
```

Example:

```text
$ pi

╭──────────────────────────────────────╮
│ Product Intelligence                 │
│ Store: Samplebrand                      │
│ Status: Healthy                      │
╰──────────────────────────────────────╯

❯ Analyze store
  Products
  Marketplaces
  Insights
  Recommendations
  Reports
  Sync
  Ask Product Intelligence

↑↓ Navigate
Enter Select
/ Search
? Help
q Quit
```

Machine interface remains available underneath:

```bash
pi status --json
pi store analyze samplebrand --json
```

---

# 26. Shared Terminal Language

PORTFOLIO terminal applications should feel related.

Common concepts may include:

```text
↑↓
navigate

Enter
select/open

Esc
back

/
search / command palette

?
contextual help

q
quit
```

Shared visual semantics:

```text
✓ Healthy
✓ Verified
● Running
○ Offline
! Warning
✕ Failed
? Unknown
```

Do not require visual identity to be identical.

The goal is:

> Learn one PORTFOLIO application and the others feel familiar.

---

# 27. Terminal UX Is Product Work

Terminal aesthetics and ergonomics are not cosmetic afterthoughts.

They include:

* information hierarchy
* navigation
* progress feedback
* discoverability
* error design
* evidence drill-down
* safe confirmations
* contextual help
* command palette
* keyboard ergonomics
* graceful offline state
* first-run experience

Do not declare a CLI "finished" merely because commands exist.

---

# 28. Human and Machine Interfaces Share the Same Core

Target:

```text
                Domain Core
                   │
        ┌──────────┼──────────┐
        │          │          │
 Interactive    Machine      API/
 Terminal       CLI/JSON     Automation
```

Do not duplicate business logic separately in each interface.

---

# 29. Terminal AI Experience

Where useful, terminal applications may expose:

```text
Ask assistantapp
Ask Researchhub
Ask Product Intelligence
```

But structured navigation remains primary.

Preferred:

```text
menus
+
search
+
structured actions
+
optional conversation
```

Not:

```text
blank chatbot
that must understand everything
```

---

# 30. Product Intelligence Relationship

Product Intelligence remains the current primary development focus after foundation maturity.

Its V1 should follow both:

```text
PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md
```

and:

```text
PORTFOLIO-TERMINAL-UX-STANDARD.md
```

plus the ecosystem principles in this directive.

Product Intelligence core must remain independently usable.

Conceptually:

```text
Product Intelligence Core
        │
        ├── marketplace connectors
        ├── SQLite
        ├── evidence
        ├── findings
        ├── recommendations
        ├── outcomes
        │
        ├── pi interactive terminal
        ├── machine interface
        ├── Telegram
        │
        ├── optional Researchhub integration
        ├── optional assistantapp integration
        └── Example Stack production contract
```

---

# 31. Product Intelligence + Researchhub

Potential integration:

```text
PI evidence/experiment
        ↓
generalizable lesson
        ↓
Researchhub export
```

Researchhub may later help with:

* research
* qualitative reasoning
* reusable frameworks
* conversational interpretation

But PI must continue operating if Researchhub is offline.

---

# 32. Product Intelligence + assistantapp

assistantapp may understand:

```text
PI installed?
PI healthy?
PI runtime reachable?
PI DB present?
PI connectors healthy?
PI version?
```

via PI's public machine interface.

assistantapp must not implement PI analysis.

---

# 33. Product Intelligence + Example Stack

Product Intelligence defines:

```text
runtime requirements
health interface
migration requirements
configuration contract
```

Example Stack owns:

```text
production deployment
runtime
backup
restore
monitoring
operational recovery
```

---

# 34. Product Intelligence + Project Pulse

Project Pulse may eventually consume:

```text
PI version
PI health
PI maturity
current focus
known debt
integration status
last verified
```

It should not consume:

```text
raw marketplace DB
customer reviews
credentials
business-private data
```

unless a future explicit requirement justifies it.

---

# 35. Future Pentest Integration

Pentest may eventually interact with ecosystem infrastructure and applications.

Potential outputs:

```text
security findings
exposure evidence
configuration weaknesses
verification results
```

These may inform:

```text
Example Stack
assistantapp
Project Pulse
Researchhub
```

through explicit contracts.

Pentest should not silently mutate production systems merely because integration exists.

---

# 36. Future Web Integration

Web-facing systems may consume domain capabilities from other projects.

But web UI should not become the canonical domain core.

Example:

```text
Web
 ↓
Product Intelligence public interface
 ↓
PI domain core
```

rather than:

```text
PI logic implemented directly inside web routes
```

The same principle applies to future web surfaces for other projects.

---

# 37. Future communityapp Integration

communityapp should remain its own mature domain system.

Potential ecosystem benefits may include:

* Example Stack deployment/runtime
* assistantapp health/operator UX
* Pulse project status
* Researchhub reusable lessons/research
* Pentest security review

But communityapp core functionality should remain independently usable.

Do not allow general ecosystem infrastructure to swallow its domain architecture.

---

# 38. Avoid Premature Platform Engineering

Do NOT currently build:

* central PORTFOLIO service bus
* Kafka
* universal event broker
* service mesh
* giant shared SDK
* centralized plugin platform
* Kubernetes solely for ecosystem communication
* universal database
* universal auth layer
* universal AI agent
* giant orchestration service

unless concrete requirements emerge.

Current scale should prefer:

```text
simple
explicit
inspectable
versionable
replaceable
```

integration mechanisms.

---

# 39. Prefer Boring Contracts

Early interoperability should favor:

* JSON
* JSONL where useful
* CLI machine output
* files with explicit schemas where appropriate
* HTTP/local APIs when justified
* SQLite within project boundaries
* documented exit codes
* explicit versions

over clever distributed infrastructure.

---

# 40. Contract Versioning

When an interface becomes consumed by multiple projects, version it.

Example:

```json
{
  "contract_version": 1,
  "project": "productintelligence",
  "status": "healthy"
}
```

Do not break consumers silently.

A public contract should evolve intentionally.

---

# 41. Health Contract

Projects with runtime behavior should eventually expose a small structured health representation.

Conceptual:

```json
{
  "contract_version": 1,
  "project": "productintelligence",
  "status": "degraded",
  "core": "healthy",
  "optional_integrations": {
    "researchhub_llm": "offline"
  }
}
```

This enables:

* assistantapp
* Project Pulse
* automation
* diagnostics

without reading internals.

---

# 42. Evidence and Verification Culture

PORTFOLIO projects should distinguish:

```text
planned
implemented
observed
verified
```

Do not treat documentation as proof of runtime state.

Do not treat a previous report as proof of current state.

When important:

```text
claim
↓
evidence
↓
verification
```

This principle applies across the ecosystem.

---

# 43. Historical Reports Are Evidence, Not Truth

Reports may become stale.

A previous:

```text
VERIFIED
```

means:

> verified at a specific time under specific evidence.

It does not mean permanently true.

Where appropriate, record:

```text
verified_at
verification_method
source
```

---

# 44. Project Metadata

As ecosystem maturity increases, projects may expose lightweight metadata.

Potential fields:

```text
project
purpose
version
maturity
health
canonical_repo
interfaces
capabilities
optional_integrations
runtime
last_verified
```

Do not implement a large metadata platform yet.

Start with documentation/contracts and evolve from actual usage.

---

# 45. Ecosystem Map

Maintain an understandable conceptual map.

Current high-level roles:

```text
                       PORTFOLIO

                         │
         ┌───────────────┼───────────────┐
         │               │               │
  assistantapp       Researchhub        Example Stack
     Operator         Knowledge       Runtime
         │               │               │
         └───────────────┼───────────────┘
                         │
        ┌────────────────┼──────────────────┐
        │                │                  │
 Product Intelligence  Project Pulse     Pentest
        │
        ├──────── Web
        │
        └──────── communityapp

        + future independent projects
```

This diagram describes conceptual relationships.

It does not imply hard runtime dependencies.

---

# 46. Dependency Test

Before introducing a cross-project dependency, ask:

```text
If Project B disappears tomorrow,
can Project A still perform its core purpose?
```

If NO:

Determine whether the dependency is truly fundamental.

If it is not:

redesign it as optional integration.

---

# 47. Shared Capability Test

Before implementing a capability already present elsewhere, ask:

```text
Does another project already own this responsibility?

Can we consume a stable contract instead?

Would consuming it create dangerous dependency?

Is duplication actually cheaper and safer here?

Has the common abstraction proven itself?
```

Do not blindly reuse.

Do not blindly duplicate.

Choose deliberately.

---

# 48. Abstraction Test

Before creating shared infrastructure:

```text
How many real implementations exist?

What exact code/behavior is repeated?

Are their requirements genuinely identical?

Will extracting this reduce complexity?

Or will it create a new dependency?
```

Prefer three lines of duplication over a bad abstraction.

---

# 49. Ecosystem Failure Philosophy

A mature ecosystem should fail locally where possible.

Example:

```text
Researchhub LLM offline
→ conversational intelligence degraded

Ubuntu production issue
→ affected production services degraded

Pulse offline
→ ecosystem dashboard unavailable

Product Intelligence connector failure
→ affected marketplace degraded

assistantapp unavailable
→ direct project interfaces still usable
```

Avoid cascading failures.

---

# 50. Recovery Independence

Each important project should eventually answer:

```text
How do I recover this project
without assuming every other PORTFOLIO project works?
```

Example Stack may improve recovery.

assistantapp may make recovery ergonomic.

Researchhub may contain lessons.

But the recovery path should remain understandable and explicit.

---

# 51. Security Boundaries

Cross-project communication should respect least privilege.

Do not share credentials merely for convenience.

A project should receive only the capabilities/data it requires.

Especially protect:

* API keys
* marketplace credentials
* infrastructure secrets
* customer PII
* private business data
* SSH material
* production credentials

Shared ecosystem awareness does not mean shared unrestricted access.

---

# 52. Local-First Preference

Where reasonable:

```text
local deterministic capability
        ↓
optional remote capability
```

This supports:

* independence
* privacy
* cost control
* resilience
* development speed

Remote/paid services may later improve quality where evidence justifies them.

---

# 53. Product Intelligence AI Cost Rule

For the current Product Intelligence phase:

```text
paid AI APIs
→ NOT default
```

Prefer:

```text
deterministic analysis
local processing
local models
free-tier provider where safe/appropriate
```

Paid models may be introduced later for production quality after:

* architecture stabilizes
* value is demonstrated
* evaluation exists
* cost is understood

---

# 54. Human Communication Contract for Claude Code

When Claude Code works on PORTFOLIO planning, architecture, standards, audits, reports, or specifications:

> The terminal is the primary communication channel with the maintainer.

Files are persistent artifacts.

They are NOT substitutes for communicating the result.

---

# 55. Claude Output Contract

Claude MUST follow these rules.

## Rule 1 — Print useful results in terminal

Always print the useful result directly in the terminal response.

Do not merely say:

```text
Saved to:
~/some/path/file.md
```

and stop.

---

## Rule 2 — If a file is created or changed

Print:

```text
FILE
exact path

ACTION
created / updated

SUMMARY
what changed

DECISIONS
important architecture/product decisions

OPEN QUESTIONS
anything unresolved

NEXT
recommended next step
```

where applicable.

---

## Rule 3 — Full Markdown requests

If the maintainer asks:

```text
md ver
```

or otherwise explicitly asks for the Markdown itself:

> Print the full Markdown in the terminal response.

This remains true even if the same content is also written to disk.

Do not force the maintainer to open Finder.

---

## Rule 4 — Long documents

For long documents:

1. write/update the canonical file if appropriate
2. print a concise but complete terminal summary
3. include all important decisions
4. include unresolved questions
5. include next steps
6. provide exact path

If the maintainer explicitly requests the full document, print the full document.

---

## Rule 5 — Reports

For audits/verifications:

Do not only save the report.

Print the actual verdict in terminal.

Example:

```text
VERDICT
Product Intelligence: MATURE WITH MINOR DEBT

Evidence:
...

Debt:
...

Next:
...
```

---

## Rule 6 — No Finder dependency

the maintainer should not need to:

```text
open Finder
search for scratchpad
locate temporary directory
open generated Markdown
```

merely to understand Claude's work.

Temporary scratch files are implementation details.

Canonical artifacts should have intentional locations.

Human-facing results should be printed.

---

# 56. Canonical vs Temporary Artifacts

Distinguish:

```text
scratch
→ temporary working artifact

report
→ potentially durable evidence

standard
→ canonical ecosystem/project rule

spec
→ canonical design definition

runbook
→ operational procedure
```

Do not place canonical artifacts only under temporary Claude scratch directories.

If a durable document is required, place it intentionally in the appropriate repository/documentation structure.

Still report its contents/status in terminal.

---

# 57. Documentation Ownership

Avoid creating documents randomly across repositories.

Before writing an ecosystem-level standard, ask:

```text
Is there already a canonical location?

Does this belong to a project?

Or is it genuinely ecosystem-level?
```

Until a dedicated ecosystem documentation home is justified, an existing suitable repository may temporarily host standards.

But physical storage location does NOT change conceptual ownership.

Example:

```text
PORTFOLIO-TERMINAL-UX-STANDARD.md
```

may currently physically live inside Product Intelligence docs.

It remains:

```text
Owner: PORTFOLIO ecosystem
```

not:

```text
Owner: Product Intelligence
```

---

# 58. Do Not Create a New Ecosystem Repo Yet

Do NOT create:

```text
portfolio-ecosystem
portfolio-standards
portfolio-platform
```

merely for these documents yet.

Wait until enough ecosystem-level artifacts exist that a dedicated home has clear value.

Generalize with evidence.

---

# 59. Current Terminal UX Standard Placement

The current ecosystem terminal UX standard is physically located under Product Intelligence documentation.

That is acceptable as a temporary hosting decision.

Do not move it solely for conceptual purity.

The important distinction is:

```text
physical location
≠
conceptual ownership
```

This ecosystem architecture directive is hosted at the same physical location for the same reason, and for consistency: one temporary home for ecosystem-level standards until evidence justifies a dedicated repository.

---

# 60. Product Intelligence Planning Documents

Current Product Intelligence planning should preserve the relationship:

```text
PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC
        │
        ├── product/domain semantics
        │
        └── references
              ↓
PORTFOLIO-TERMINAL-UX-STANDARD
        │
        └── ecosystem terminal interaction semantics
```

This ecosystem architecture directive adds:

```text
PORTFOLIO ecosystem architecture/interoperability semantics
```

Do not duplicate entire standards into every project specification.

Reference them where appropriate.

---

# 61. Future Standard Structure

As real needs emerge, ecosystem standards may eventually include:

```text
Terminal UX
Interoperability
Health Contracts
Capability Discovery
Evidence / Verification
Security Boundaries
Project Metadata
AI Provider Contracts
```

Do not write all of these as separate frameworks today.

Create standards only when actual repeated requirements justify them.

---

# 62. Current Ecosystem Philosophy

The ecosystem should optimize simultaneously for:

```text
PROJECT AUTONOMY
+
ECOSYSTEM COHERENCE
```

Too much autonomy without conventions:

```text
fragmentation
duplication
reinvention
```

Too much centralization:

```text
coupling
fragility
complexity
dependency chains
```

Target:

```text
independent cores
+
shared language
+
stable contracts
+
optional adapters
```

---

# 63. Architecture Decision Heuristic

When choosing between:

```text
duplicate
share
integrate
centralize
```

ask:

1. Who owns the responsibility?
2. Is the capability domain-specific?
3. Is there proven repetition?
4. Would sharing create runtime dependency?
5. Can a contract solve the problem instead?
6. What happens when one side is offline?
7. Can both projects still mature independently?
8. Does this make the ecosystem easier to understand?

Choose the simplest architecture satisfying those constraints.

---

# 64. Anti-Reinvention Principle

PORTFOLIO projects should not repeatedly solve the same mature problem independently without checking ecosystem precedent.

Before building a new:

* status model
* health model
* terminal navigation pattern
* backup metadata format
* machine output format
* AI provider abstraction
* capability representation

first inspect existing PORTFOLIO patterns.

But:

> Existing precedent is evidence, not an automatic mandate.

Reuse the concept where it fits.

Do not force-fit unrelated domains.

---

# 65. Future AI Tool Discovery

If the Researchhub local LLM eventually communicates with several PORTFOLIO applications, it should discover/use structured tools.

Conceptually:

```text
Researchhub LLM

"What is wrong with Product Intelligence?"
        ↓
discover:
pi.health
pi.status
pi.sync_history
        ↓
call structured operation
        ↓
receive evidence
        ↓
explain
```

Not:

```text
LLM gets arbitrary shell access
and guesses what to run.
```

Tool permissions and boundaries must remain explicit.

---

# 66. Future Cross-Project Questions

Eventually, ecosystem intelligence may support questions such as:

```text
Which projects currently have unresolved debt?

Which production services affect Product Intelligence?

What changed across the ecosystem this week?

Which project needs attention first?

What reusable lesson from Product Intelligence belongs in Researchhub?

Which security findings affect production infrastructure?
```

These should be answered from structured project evidence/contracts where possible.

Project Pulse and Researchhub may collaborate here.

Neither should require unrestricted internal access to every project.

---

# 67. Avoid Ecosystem Theater

Do not build integrations merely to make the ecosystem appear connected.

An integration must provide measurable utility.

Bad:

```text
PI sends every event to Researchhub
because "ecosystem."
```

Good:

```text
PI exports a validated reusable experiment result
to Researchhub because it has durable learning value.
```

Bad:

```text
Pulse mirrors every project database.
```

Good:

```text
Pulse consumes health/maturity metadata.
```

---

# 68. Current Architecture Priority

Do not pause Product Intelligence development to build an ecosystem platform.

The current sequence should remain approximately:

```text
Foundation maturity
        ✓
        ↓
Ecosystem architecture principles
        ↓
Product Intelligence domain specification
        ↓
PI architecture/schema review
        ↓
PI V1 implementation
        ↓
real integration needs emerge
        ↓
extract ecosystem contracts
        ↓
future projects adopt proven patterns
```

The ecosystem standard should guide development.

It should not become a new infrastructure project.

---

# 69. Product Intelligence V1 Planning Priority

Before major implementation, refine:

```text
Tenant
Store
Channel Account
Listing
Canonical Product

Evidence
Finding
Recommendation
Decision
Outcome

Marketplace connector contract

SQLite schema

Interactive pi experience

Telegram experience

Free/local AI routing
```

while respecting ecosystem boundaries defined here.

---

# 70. Terminal UX and Ecosystem Architecture Are Related

The terminal UX standard and interoperability architecture reinforce each other.

Example:

```text
Human
 ↓
pi interactive cockpit
 ↓
PI domain core
 ↓
PI public machine contract
 ↓
optional ecosystem consumers
      ├── assistantapp
      ├── Pulse
      └── Researchhub
```

The interactive UI should not itself become the integration contract.

The underlying structured domain interface should.

---

# 71. Canonical Layering Pattern

For terminal-facing PORTFOLIO projects, prefer:

```text
┌──────────────────────────────────────┐
│ Human Interactive Terminal          │
├──────────────────────────────────────┤
│ Optional Conversational Layer       │
├──────────────────────────────────────┤
│ Public Machine Contract             │
├──────────────────────────────────────┤
│ Domain Core                         │
├──────────────────────────────────────┤
│ Project-Owned Storage / Runtime     │
└──────────────────────────────────────┘

           optional adapters
                  │
        ┌─────────┼─────────┐
        ▼         ▼         ▼
      Researchhub      SO       Pulse
```

Exact implementation may differ.

The separation is the important part.

---

# 72. Project Boundary Test

A mature project should be able to answer:

```text
What do I own?

What do I expose?

What do I consume?

What is optional?

What happens offline?

Where is my canonical state?

How am I recovered?

How am I verified?
```

If these answers are unclear, architecture maturity is incomplete.

---

# 73. Ecosystem Boundary Test

The ecosystem should be able to answer:

```text
Which project owns this capability?

How do projects communicate?

Which integrations are optional?

What shared conventions exist?

Which contracts are public?

Which project is currently degraded?

Can one project fail without cascading failure?

Can a new project join without understanding every repo?
```

If these become difficult to answer, ecosystem complexity is growing too quickly.

---

# 74. New Project Onboarding Principle

When a future PORTFOLIO project appears, it should not require bespoke integration with everything.

Ideally it only needs to decide:

```text
Does it need an interactive terminal?

Does it expose machine status?

Does it integrate with assistantapp?

Does Pulse need metadata?

Does it produce reusable Researchhub knowledge?

Does Example Stack operate its production runtime?

Does it need security review from Pentest?
```

All answers may be NO.

Integration should follow need.

---

# 75. No Mandatory Ecosystem Membership Ceremony

A small project does not need:

* capability manifests
* health APIs
* Pulse integration
* Researchhub integration
* assistantapp integration

on day one.

Introduce ecosystem surfaces as the project matures and actual value appears.

This prevents architecture bureaucracy.

---

# 76. Mature Ecosystem Goal

Long term, PORTFOLIO should feel like:

```text
many focused systems
that understand how to cooperate
```

not:

```text
many isolated scripts
```

and not:

```text
one enormous platform
```

---

# 77. Claude Code Execution Behavior for This Directive

For this task, Claude should:

1. inspect the existing Product Intelligence planning docs
2. inspect the current `PORTFOLIO-TERMINAL-UX-STANDARD.md`
3. preserve existing valid decisions
4. integrate these ecosystem architecture principles without unnecessary duplication
5. determine the cleanest documentation relationship
6. avoid creating a new repository
7. avoid implementation work
8. avoid touching unrelated repos
9. avoid building shared frameworks
10. report all decisions directly in terminal

If a durable ecosystem architecture document is justified, create/update it in the most appropriate existing documentation location.

Do not create a temporary-only canonical document.

---

# 78. Required Claude Terminal Report

At completion, print:

```text
PORTFOLIO ECOSYSTEM ARCHITECTURE UPDATE

VERDICT
...

FILES
created:
...

updated:
...

unchanged:
...

CANONICAL RELATIONSHIPS
...

KEY PRINCIPLES
...

PRODUCT INTELLIGENCE IMPACT
...

TERMINAL UX IMPACT
...

FUTURE PROJECT IMPACT
...

IMPLEMENTATION
NONE / exact changes

OPEN QUESTIONS
...

NEXT RECOMMENDED STEP
...
```

Do NOT make the maintainer open Finder to understand the result.

---

# 79. Stop Condition

This directive is architecture/documentation work.

STOP before:

* implementing Product Intelligence
* changing production
* changing Ubuntu runtime
* modifying Researchhub runtime
* modifying assistantapp implementation
* modifying Example Stack implementation
* creating shared frameworks
* introducing new services
* adding paid AI providers
* changing marketplace integrations

unless separately and explicitly instructed.

---

# 80. Final Ecosystem Principle

PORTFOLIO should optimize for:

```text
                 COHERENCE

                    ▲
                    │
        shared language/contracts
                    │
                    │
INDEPENDENCE ◄──────┼──────► INTEROPERABILITY
                    │
                    │
             optional adapters
                    │
                    ▼

                RESILIENCE
```

Every project should become mature in itself.

The ecosystem should become mature as a whole.

Neither goal should destroy the other.

---

# CANONICAL SUMMARY

```text
PORTFOLIO ECOSYSTEM

Focused Independent Projects
          │
          ├── own their domain
          ├── own their canonical state
          ├── expose explicit contracts
          └── work independently
                    │
                    ▼
             Shared Conventions
                    │
          ┌─────────┼─────────┐
          │         │         │
     Terminal UX   Health   Vocabulary
          │         │         │
          └─────────┼─────────┘
                    ▼
            Optional Integrations
                    │
      ┌─────────────┼─────────────┐
      │             │             │
 assistantapp   Researchhub       Project Pulse
      │             │             │
      └─────────────┼─────────────┘
                    │
                    ▼
            Ecosystem Coherence

Example Stack
→ runtime / operations foundation

Product Intelligence
→ business / marketplace intelligence

Pentest
→ security domain

communityapp
→ independent application domain

Web
→ web-facing surfaces

Future projects
→ join through need, not bureaucracy
```

## The rule to remember

> **Communicate deeply. Depend lightly.**

And for every project:

> **Independent core. Explicit contract. Optional integration. Graceful degradation.**

And for shared infrastructure:

> **Shared conventions before shared frameworks.**

And for AI:

> **Intelligence is optional. Deterministic software remains authoritative.**

And for terminal UX:

> **Human-first. Discoverable. Ergonomic. Machine-friendly underneath.**

And for Claude Code:

> **Files preserve the work. The terminal communicates the work. Never make the maintainer hunt through Finder merely to understand what was done.**
