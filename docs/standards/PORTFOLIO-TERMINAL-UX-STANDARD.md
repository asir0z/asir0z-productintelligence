# PORTFOLIO TERMINAL UX STANDARD

> **Owner:** PORTFOLIO ecosystem
> **Scope:** assistantapp, Researchhub, Product Intelligence, and future PORTFOLIO projects
> **Status:** Canonical UX direction
> **Principle:** Human-first interactive terminal applications, machine-friendly automation underneath
> **AI:** Optional enhancement, never a hard dependency
> **Parent directive:** [`PORTFOLIO-ECOSYSTEM-ARCHITECTURE-STANDARD.md`](./PORTFOLIO-ECOSYSTEM-ARCHITECTURE-STANDARD.md) — this document remains canonical and unchanged; the ecosystem directive references it rather than duplicating it.

---

# 0. Purpose

PORTFOLIO projects should not expose their primary user experience as collections of commands, flags, and implementation details.

The preferred interface is:

> A polished, ergonomic, interactive terminal application that feels closer to Claude Code / Codex-style terminal software than to a traditional Unix command utility.

The terminal experience is part of the product.

A user should be able to open:

```text
so
ctx
pi
```

and work primarily through:

* menus
* keyboard navigation
* searchable actions
* context-sensitive options
* status views
* drill-down screens
* conversational input where useful

without needing to memorize command syntax.

---

# 1. Ecosystem Applications

Current conceptual applications:

```text
so
→ assistantapp
→ systems / operator cockpit

ctx
→ Researchhub
→ knowledge / research / learning cockpit

pi
→ Product Intelligence
→ business / marketplace intelligence cockpit
```

Example Stack remains primarily an infrastructure/runtime foundation rather than a separate daily interactive application.

Its operations should generally surface through assistantapp where human interaction is useful.

Future PORTFOLIO projects should follow the same terminal interaction philosophy when appropriate.

---

# 2. Human Interface vs Machine Interface

Every mature terminal-facing project may expose two layers.

## Human interface

Primary experience:

```text
pi
```

opens an interactive terminal application.

Example:

```text
╭─────────────────────────────────────────╮
│ Product Intelligence                    │
│ Store: Samplebrand                         │
│ Status: Healthy                         │
╰─────────────────────────────────────────╯

What do you want to do?

❯ Analyze store
  Inspect product
  Compare marketplaces
  Sync marketplace data
  View insights
  View recommendations
  Generate report
  Ask Product Intelligence
  Settings / Connections

↑↓ Navigate
Enter Select
/ Search
? Help
q Quit
```

The user should not need to know commands such as:

```bash
pi analyze --tenant samplebrand --scope all --format summary
```

to perform normal work.

---

## Machine interface

A deterministic command/subcommand layer may still exist underneath:

```bash
pi store analyze samplebrand --json
pi sync samplebrand
pi status --json
```

This exists primarily for:

* automation
* n8n
* scripting
* tests
* CI
* assistantapp
* APIs
* agent/tool execution

It is secondary to the human experience.

---

# 3. Canonical Principle

Unless explicitly stated otherwise:

> "CLI" in PORTFOLIO project documentation means a human-first interactive terminal application plus a secondary machine-oriented command interface.

Do not interpret "build a CLI" as:

> create dozens of commands and flags and require the user to memorize them.

---

# 4. Interaction Standard

Common interaction vocabulary across PORTFOLIO terminal applications should converge around:

```text
↑ / ↓
→ navigate choices

Enter
→ select / open / confirm safe action

Esc
→ back / dismiss

q
→ quit current application or view where appropriate

/
→ search / command palette / fuzzy finder

?
→ contextual help

Tab
→ move focus where multi-pane interaction exists
```

Exact behavior may vary where platform/terminal limitations require it.

Predictability matters more than rigid uniformity.

---

# 5. Terminal UX Characteristics

PORTFOLIO terminal applications should favor:

* clean spacing
* restrained visual hierarchy
* readable typography within terminal limitations
* semantic colors
* keyboard-first operation
* fast navigation
* fuzzy search
* breadcrumbs
* clear loading/progress states
* contextual actions
* useful empty states
* concise errors
* evidence drill-down
* predictable back navigation
* reversible actions
* safe confirmations

Avoid:

* excessive animations
* decorative noise
* huge ASCII logos on every screen
* walls of logs
* cryptic error codes without explanation
* menus several levels deep without breadcrumbs
* confirmation prompts for harmless read-only actions
* requiring mouse interaction
* constant switching back to raw shell commands

---

# 6. Visual Language

Applications should look related without being visually identical.

Possible common concepts:

```text
╭────────────────────────────────────────╮
│ Application / Context                  │
│ Status                                 │
╰────────────────────────────────────────╯
```

Semantic status vocabulary:

```text
✓ Healthy
✓ Verified
● Running
○ Offline
! Warning
✕ Failed
? Unknown
```

Colors, when supported, should communicate meaning rather than decoration.

Example:

```text
green
→ success / healthy

yellow
→ warning / attention

red
→ failure / destructive risk

blue/cyan
→ information / active context

dim
→ secondary metadata
```

Do not depend on color alone to communicate state.

---

# 7. Information Hierarchy

Prefer:

```text
summary
↓
important findings
↓
available actions
↓
details on demand
↓
raw evidence if requested
```

Do not show raw logs or database rows as the first interaction.

Example:

```text
Store Health

Products       42
Listings       87
Channels        5
Open findings  11
High priority   3

❯ View priority findings
  Browse products
  Compare channels
  View sync health
  Open raw evidence
```

---

# 8. Drill-Down Philosophy

A terminal interface should allow progressive exploration.

Example:

```text
Samplebrand
   ↓
Products
   ↓
Ceramic Mug #17
   ↓
Marketplace Listings
   ↓
Amazon
   ↓
Customer Complaints
   ↓
Packaging
   ↓
Underlying Reviews
```

The user should be able to move from:

```text
summary
```

to:

```text
evidence
```

without leaving the application.

---

# 9. Action Screens

Important recommendations/actions should provide context before execution.

Example:

```text
# Improve Packaging Presentation

Priority      HIGH
Confidence    87%
Scope         Amazon / 6 products

Why

Packaging-related complaints increased
across the last three snapshots.

Evidence

• 37 review mentions
• +42% versus previous period
• concentrated in two SKU families

Suggested action

Review packaging durability and update
listing expectations.

Measure

Track packaging complaint frequency
for the next 30 days.

❯ Accept
  Modify
  Defer
  Reject
  View evidence
```

This interaction pattern can also apply outside Product Intelligence.

---

# 10. Destructive Action Standard

Destructive or difficult-to-reverse actions require explicit friction.

Examples:

* deleting data
* revoking credentials
* resetting repository state
* removing environments
* destructive marketplace changes
* production mutations

The application should show:

```text
WHAT WILL CHANGE

WHY

SCOPE

RECOVERY / ROLLBACK

CONFIRMATION
```

Example:

```text
Delete local snapshot history?

This will remove:
342 historical snapshots

This will NOT remove:
current marketplace data
recommendations
reports

Backup available:
YES

Type DELETE to continue
```

Do not ask for strong confirmations for routine safe actions.

---

# 11. Error Philosophy

Bad:

```text
Error 500
```

Better:

```text
Marketplace sync failed

Etsy did not respond before the timeout.

Your existing data is unchanged.

❯ Retry
  View connector status
  View technical details
  Back
```

Technical information should remain available but not dominate normal UX.

---

# 12. Offline / Degraded Mode

Core deterministic functionality must remain available when AI or remote services are unavailable where technically possible.

Example:

```text
Local AI
○ Offline

Core Product Intelligence features remain available.

Unavailable:
• natural-language Q&A
• qualitative synthesis

Available:
✓ marketplace data
✓ deterministic analysis
✓ stored findings
✓ reports
```

The system must degrade gracefully.

---

# 13. AI Interaction Layer

PORTFOLIO terminal applications may later expose conversational interaction.

Example:

```text
╭─ Ask Product Intelligence ───────────────────────╮
│ Which Samplebrand product needs attention first?   │
╰──────────────────────────────────────────────────╯
```

or:

```text
╭─ Ask Researchhub ─────────────────────────────────────╮
│ How does this concept connect to emergence?      │
╰──────────────────────────────────────────────────╯
```

or:

```text
╭─ Ask assistantapp ─────────────────────────────╮
│ Why is this service unhealthy?                   │
╰──────────────────────────────────────────────────╯
```

The AI layer should use tools/domain APIs underneath rather than inventing system state.

---

# 14. Local Researchhub LLM

A future shared conversational layer may use the local Researchhub LLM hosted on the Ubuntu environment.

Conceptual architecture:

```text
             PORTFOLIO Terminal Applications

           so          ctx          pi
            │           │           │
            └───────────┼───────────┘
                        │
                 conversational layer
                        │
                 Local Researchhub LLM
                        │
                   Ubuntu runtime
```

Possible uses:

```text
natural language
        ↓
intent interpretation
        ↓
tool/domain operation
        ↓
evidence retrieval
        ↓
explanation / synthesis
```

---

# 15. AI Must Not Become the Operating System

LLM behavior is optional.

Core operations must remain deterministic.

Bad architecture:

```text
User
 ↓
LLM
 ↓
maybe performs operation
```

Preferred architecture:

```text
User
 ↓
Interactive terminal
 ↓
Domain operation
 ↓
deterministic result

optional:
result/evidence
 ↓
LLM
 ↓
explanation
```

For natural-language actions:

```text
User intent
 ↓
LLM interpretation
 ↓
structured tool call
 ↓
deterministic domain operation
 ↓
evidence/result
 ↓
LLM explanation
```

The LLM should not directly manipulate arbitrary system state.

---

# 16. AI Failure Must Not Break Core UX

If the local Researchhub LLM is unavailable:

```text
AI features
→ degraded/offline

menus
→ continue working

domain commands
→ continue working

status
→ continue working

automation
→ continue working
```

Applications must not require an LLM merely to navigate menus or perform deterministic operations.

---

# 17. assistantapp UX

`so` is the operator cockpit.

Examples of human-facing areas:

```text
System Health
Machines
Projects
Runtime
Repositories
Networking
Backups
Diagnostics
Recovery
```

Example opening:

```text
assistantapp

Systems

✓ Mac             Healthy
○ WINLAB          Offline
✓ Ubuntu Server   Healthy

Projects

✓ Researchhub
✓ Product Intelligence
✓ Example Stack

What do you want to inspect?

❯ Systems
  Projects
  Health
  Backups
  Diagnostics
  Ask assistantapp
```

assistantapp owns operator experience.

It should not absorb domain logic from other products.

---

# 18. Researchhub UX

`ctx` is the knowledge/research/learning cockpit.

Possible areas:

```text
Knowledge
Concepts
Questions
Models
Research
Evidence
Experiments
Learning
Ask Researchhub
```

Example:

```text
Researchhub

Recent

• Emergence and local interaction rules
• Agent-based modeling
• Institutional formation

❯ Continue research
  Explore concepts
  Open questions
  Search knowledge
  Ask Researchhub
```

Researchhub's terminal UX should make exploration comfortable rather than exposing raw storage structures.

---

# 19. Product Intelligence UX

`pi` is the Product Intelligence cockpit.

Possible main areas:

```text
Stores
Products
Marketplaces
Insights
Recommendations
Reports
Sync
Connections
Ask Product Intelligence
```

Example:

```text
Product Intelligence

Tenant
Samplebrand

Channels
✓ Amazon
✓ Etsy
✓ Trendyol
✓ Hepsiburada
✓ Shopier

❯ Analyze store
  Products
  Marketplaces
  Insights
  Recommendations
  Reports
  Sync
  Ask Product Intelligence
```

Product Intelligence should feel like a business intelligence application, not a developer utility.

---

# 20. Shared UX, Separate Domains

Common terminal behavior may be standardized.

Domain logic must remain separate.

```text
PORTFOLIO terminal UX conventions
        │
        ├── so
        ├── ctx
        └── pi
```

Do NOT create:

```text
one giant PORTFOLIO application
```

merely to share components.

Each project retains:

* repository ownership
* domain model
* business logic
* lifecycle
* versioning

---

# 21. Shared Library Rule

Do NOT immediately create:

```text
portfolio-terminal-ui
```

or another shared framework.

First implement the UX naturally in at least two applications.

Observe actual repetition.

Only extract reusable components when repeated patterns are proven.

Potential future reusable elements may include:

* menus
* selectors
* status badges
* tables
* progress indicators
* breadcrumbs
* confirmation screens
* search palettes
* error views

Generalize with evidence.

---

# 22. Technology Selection

The UX standard does NOT currently mandate one framework.

Potential ecosystems may include:

```text
Python
→ Textual
→ Rich
→ prompt_toolkit
→ questionary

Node/TypeScript
→ Ink
→ blessed-family tools
→ other mature TUI frameworks
```

Before implementation, evaluate current maintained options and choose based on:

* maturity
* keyboard UX
* cross-platform behavior
* testing
* performance
* maintainability
* accessibility
* compatibility with existing project language/runtime

Do not introduce a new language merely for terminal aesthetics without strong justification.

---

# 23. Cross-Platform Requirement

PORTFOLIO terminal applications should work consistently across intended environments.

Relevant platforms:

```text
macOS
Windows
Linux / Ubuntu
```

The experience should be conceptually consistent even when implementation details differ.

Do not assume:

```text
ANSI support
shell behavior
path format
terminal capabilities
```

are identical.

Graceful fallback is preferred over brittle visual perfection.

---

# 24. Terminal Capability Detection

Applications may detect capabilities such as:

* color support
* Unicode support
* terminal width/height
* interactive vs non-interactive session
* CI/piped environment

Interactive mode:

```text
full TUI
```

Non-interactive mode:

```text
plain deterministic output
```

Example:

```bash
pi status
```

may show an interactive dashboard in a terminal.

While:

```bash
pi status --json
```

produces machine-readable output.

---

# 25. Automation Contract

Every action that matters for automation should eventually have a structured machine representation.

Human:

```text
Analyze Samplebrand
```

Machine:

```text
operation: store.analyze
store: samplebrand
scope: all
```

Possible machine outputs:

```text
JSON
exit codes
structured events
```

This allows:

* n8n
* scripts
* CI
* agents
* assistantapp

to use the same domain capabilities as the human UI.

---

# 26. Keyboard-First Philosophy

The default user should be able to operate the entire application without a mouse.

Mouse support may be added if the chosen framework provides it naturally.

It is not required for core navigation.

Target:

```text
open
→ navigate
→ inspect
→ act
→ return
```

with minimal hand movement.

---

# 27. Command Palette

Where useful:

```text
/
```

opens a searchable command/action palette.

Example:

```text
Search actions...

> sync

  Sync Samplebrand
  View sync history
  Connector status
  Sync settings
```

This reduces deep menu navigation and command memorization.

---

# 28. Contextual Help

`?` should generally answer:

> What can I do from here?

rather than dumping a traditional CLI man page.

Example:

```text
Product View Help

Enter   Open selected item
/       Search
r       Generate report
s       Sync product
?       Help
Esc     Back
q       Quit
```

---

# 29. Conversational UX

When AI is enabled, conversation should coexist with structured interaction.

Do not replace menus with a blank chatbot screen.

Preferred:

```text
structured UI
+
optional conversational entry
```

Example:

```text
Products
Insights
Recommendations
Reports

────────────────────────────

Ask:
> Why is Amazon weaker than Etsy?
```

The conversation should be grounded in current application context.

---

# 30. Evidence-Aware Answers

When an application includes intelligence/reasoning, AI responses should expose evidence.

Example:

```text
Amazon appears weaker primarily due to packaging complaints.

Confidence
87%

Evidence
• 37 packaging-related reviews
• +42% over previous snapshot
• Amazon rating is 0.4 below Etsy
• complaints concentrated in two products

❯ View evidence
  Open products
  Ask follow-up
```

Avoid:

```text
The AI thinks Amazon needs improvement.
```

---

# 31. Progress UX

Long-running operations should clearly communicate state.

Example:

```text
Syncing Samplebrand

✓ Amazon
✓ Etsy
● Trendyol
○ Hepsiburada
○ Shopier

3 / 5 channels
```

Where cancellation is safe, expose it.

Never leave the user staring at a frozen terminal without feedback.

---

# 32. Background Operations

If long-running jobs become necessary later:

```text
Jobs
```

may become a common concept.

Example:

```text
Jobs

✓ Amazon sync       2m ago
● Full store scan   running
✕ Etsy reviews      failed

❯ Open running job
  Retry failed job
  History
```

Do not build a job framework before actual need exists.

---

# 33. Configuration UX

Users should not normally have to hand-edit configuration files for routine setup.

Prefer:

```text
Settings
Connections
Providers
Stores
```

interactive configuration.

Configuration files/env vars may still exist underneath for:

* automation
* deployment
* advanced use

Secrets must be handled safely.

---

# 34. First-Run Experience

Where relevant:

```text
Welcome to Product Intelligence

No store configured yet.

❯ Add store
  Import configuration
  Demo mode
  Exit
```

Avoid requiring users to read README instructions before the application becomes usable.

---

# 35. Documentation Relationship

The terminal application should make routine operation self-explanatory.

Documentation remains important for:

* architecture
* recovery
* advanced configuration
* development
* troubleshooting

But normal usage should not require:

```text
open README
copy command
edit flag
retry
```

---

# 36. UX Testing

Terminal UX should eventually be evaluated using concrete workflows.

Examples:

```text
Ca maintainer analyze a store without remembering a command?

Ca maintainer find why a product received a recommendation?

Ca maintainer diagnose an unhealthy service without opening five terminals?

Ca maintainer navigate Researchhub research without knowing storage paths?

Can a first-time user understand where to go next?
```

Optimize for workflows, not screenshots.

---

# 37. Performance

Interactive applications should feel immediate.

Target principles:

* startup should be fast
* menus should respond instantly
* network/LLM operations should not freeze navigation
* slow work should show progress
* cached state may be shown with timestamps

Do not call an LLM merely to draw or populate a menu.

---

# 38. Accessibility / Fallback

Applications should remain understandable:

* without color
* on narrow terminals where practical
* through plain-text output mode
* when Unicode rendering is limited

Do not encode essential information solely through icons/colors.

---

# 39. Product Intelligence Specification Update

The Product Intelligence V1 specification should interpret:

```text
CLI — Primary Operator Interface
```

as:

```text
Interactive Product Intelligence Terminal Application
```

with:

```text
pi
→ primary human cockpit

pi <subcommands> / --json
→ secondary automation interface
```

The existing domain specification remains valid; this document refines the meaning of its CLI sections.

---

# 40. Researchhub Local LLM — Future Phase

The Ubuntu-hosted Researchhub LLM may eventually provide a shared optional intelligence interface across PORTFOLIO terminal applications.

Do not integrate this prematurely.

Prerequisites should include:

* stable local model runtime
* explicit tool contracts
* permission boundaries
* context isolation
* application-specific grounding
* graceful offline behavior
* measurable usefulness

Initial applications must remain functional without it.

---

# 41. Security Boundary for Conversational Actions

A conversational model may propose or prepare an action.

High-risk mutations still follow application safety policy.

Example:

```text
User:
Remove the stale deployment.

AI:
I found one candidate deployment.

Target:
...

Impact:
...

Rollback:
...

[ Review action ]
```

The model should not silently execute destructive operations solely from natural language interpretation.

---

# 42. No AI Theater

Do not add conversational AI where menus or deterministic logic are better.

Bad:

```text
Ask AI to list configured stores
```

when:

```text
Stores
```

can render instantly.

Use AI where it adds:

* interpretation
* synthesis
* natural-language retrieval
* explanation
* planning
* qualitative analysis

not where normal software is superior.

---

# 43. Ecosystem UX Objective

Long term, a maintainer terminal session should feel coherent:

```text
$ so
→ operate systems

$ ctx
→ explore knowledge

$ pi
→ operate Product Intelligence
```

The applications should feel related enough that learning one makes the others intuitive.

But each should remain clearly itself.

---

# 44. Explicit Non-Goals

Do NOT currently:

* merge all projects into one CLI
* create one giant command tree
* create a shared UI framework prematurely
* require Researchhub LLM for operation
* replace deterministic commands with AI
* build desktop GUI versions
* create terminal animations for aesthetics alone
* expose every internal operation in the UI
* optimize for developer cleverness over operator ergonomics

---

# 45. Design Test

Before accepting a terminal feature, ask:

```text
Can the user discover it?

Can the user understand it?

Can the user operate it without memorization?

Can they see what happened?

Can they recover from a mistake?

Is AI actually needed here?

Does this feel like part of the same PORTFOLIO ecosystem?
```

---

# 46. Implementation Rule

When a project begins terminal UI implementation:

```text
domain core
      ↓
machine-callable actions
      ↓
interactive UX
      ↓
optional conversational layer
```

Do not implement business logic directly inside view/render code.

Do not implement business logic inside LLM prompts.

---

# 47. Relationship to assistantapp

assistantapp is likely the first natural reference implementation for the shared terminal UX language because it already represents operator interaction across the ecosystem.

However:

> assistantapp does not own the UI implementations of other projects.

It may influence the shared interaction language.

Each project owns its own application.

---

# 48. Relationship to Product Intelligence

Product Intelligence should use this standard from its first new V1 implementation.

The intended interface hierarchy becomes:

```text
PRIMARY
pi interactive application

SECONDARY
Telegram

MACHINE
pi structured commands / JSON

LATER
Web

OPTIONAL LATER
Researchhub local conversational intelligence
```

Telegram remains especially useful for:

* remote queries
* notifications
* alerts
* report delivery
* quick actions

The terminal application remains the primary deep operator workspace.

---

# 49. Relationship to Researchhub

Researchhub should eventually become approachable through the same interaction language.

The long-term objective is not merely:

```text
database + CLI
```

but:

```text
research / knowledge cockpit
```

with:

* exploration
* search
* conceptual navigation
* questions
* evidence
* optional conversation

without requiring knowledge of internal file/storage structure.

---

# 50. Final Principle

PORTFOLIO terminal software should feel like software, not like shell syntax.

The goal is:

```text
discover
→ navigate
→ understand
→ act
→ verify
```

not:

```text
memorize command
→ remember flag
→ copy path
→ read logs
```

And AI should extend that experience:

```text
structured software
+
optional intelligence
```

not replace it.

---

# Canonical Summary

```text
PORTFOLIO TERMINAL UX

Human
   ↓
Interactive Terminal Application
   │
   ├── menus
   ├── search
   ├── navigation
   ├── status
   ├── evidence
   ├── actions
   └── optional conversation
            │
            ▼
      Local Researchhub LLM
          (future)

Underneath
   ↓
Deterministic Domain Core
   ↓
Machine CLI / JSON / API
   ↓
Automation / n8n / agents
```

**Human-first. Deterministic underneath. AI optional. Ergonomics are part of the product.**
