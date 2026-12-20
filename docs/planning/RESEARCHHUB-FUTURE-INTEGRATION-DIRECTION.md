<!-- Owner directive recorded 2026-09-15. Deferred until explicit Lagrange → Researchhub authorization. -->

# FOLLOW-UP — RESEARCHHUB PERSONAL / ACADEMIC / PROFESSIONAL INTEGRATION SURFACE

This is a FOLLOW-UP to the current Lagrange / Product Intelligence mission.

IMPORTANT:

Do NOT interrupt the current Lagrange work.

Do NOT start implementing Researchhub yet.

First finish the Product Intelligence milestone according to the existing
Lagrange mission.

After the owner explicitly authorizes the Lagrange → Researchhub transition, preserve
the following as canonical Researchhub direction.

---

# 0. PURPOSE

Researchhub must eventually become the user's general intelligence and context layer
across:

PERSONAL LIFE
+
BOĞAZİÇİ / ACADEMIC LIFE
+
PROFESSIONAL LIFE
+
PROJECTS
+
LAGRANGE
+
PROJECT PULSE
+
clientapp
+
FUTURE CYBER / KALI SYSTEMS

This must NOT become a pile of unrelated integrations.

The goal is a coherent personal AI operating surface where each external system
remains authoritative for the information it owns and Researchhub provides:

CONTEXT
MEMORY
SEARCH
REASONING
PLANNING
CROSS-SYSTEM CONNECTIONS
PROVENANCE
CONVERSATION
CONTROLLED ACTIONS

---

# 1. PRIMARY PERSONAL IDENTITY / COMMUNICATION SURFACE

Canonical personal domain:

example.invalid

Primary personal email identity:

owner@example.invalid

Eventually investigate and integrate the actual mail system behind this address.

Do NOT assume which provider hosts it.

Discover the real architecture first.

Researchhub should eventually be able to reason over authorized email context such as:

messages
threads
people
organizations
attachments
deadlines
meetings
commitments
applications
academic communication
professional correspondence

But:

READ
DRAFT
SEND
DELETE
ARCHIVE
LABEL

are distinct capabilities.

Reading email does NOT imply permission to send email.

Drafting does NOT imply permission to send.

Never silently send mail.

---

# 2. GMAIL / GOOGLE ACCOUNT

Integrate Gmail where authorized.

Potential Researchhub capabilities:

- search mail;
- summarize threads;
- identify unanswered important messages;
- extract deadlines;
- connect emails to people/projects/courses;
- prepare drafts;
- identify attachments relevant to academic/professional work;
- connect correspondence to Calendar/tasks.

Preserve:

SOURCE EMAIL
≠
RESEARCHHUB MEMORY
≠
RESEARCHHUB INFERENCE

Every important derived fact should retain provenance back to the source message
where practical.

Never invent correspondence history.

---

# 3. GOOGLE CALENDAR

Google Calendar should become a first-class temporal source.

Researchhub should understand:

events
classes
meetings
appointments
deadlines
travel
interviews
exams
study blocks
personal commitments

Architecture should distinguish:

READ CALENDAR
PROPOSE EVENT
CREATE EVENT
MODIFY EVENT
DELETE EVENT

These are separate permission/action levels.

Researchhub may reason:

"Your exam is Thursday and you have two meetings Wednesday."

But a source event remains authoritative.

Researchhub should not mutate calendar state merely because it generated a plan.

---

# 4. BOĞAZİÇİ UNIVERSITY ACADEMIC CONTEXT

Researchhub should eventually understand the user's Boğaziçi academic environment.

Potential authoritative sources include, where technically and legally
appropriate:

Boğaziçi academic calendar
registration system
course catalog
department/course pages
Moodle
syllabi
course schedules
exam schedules
assignment deadlines
announcements
official university email
grades where authorized
academic regulations
graduation requirements

Do not build brittle hardcoded assumptions around the current semester.

Model the academic domain explicitly.

---

# 5. BOĞAZİÇİ ACADEMIC CALENDAR

Treat the official Boğaziçi academic calendar as a temporal authority for:

registration periods
add/drop
withdrawal deadlines
semester start/end
holidays
exam periods
grade deadlines
other official academic dates

Researchhub should be able to connect:

OFFICIAL ACADEMIC DATE
+
PERSONAL CALENDAR
+
COURSE WORKLOAD
+
TASKS
+
EMAIL / MOODLE ANNOUNCEMENTS

Example:

"Add/drop closes Friday, and Course X still has an unresolved registration
decision."

But Researchhub must preserve the distinction between:

OFFICIAL UNIVERSITY DEADLINE

and

RESEARCHHUB-GENERATED PERSONAL TARGET DATE.

---

# 6. BOĞAZİÇİ REGISTRATION

Registration is a consequential system.

Treat it differently from ordinary information retrieval.

Potential capabilities:

READ:
- offered courses;
- sections;
- schedules;
- prerequisites;
- quotas where available;
- conflicts;
- registration status.

REASON:
- compare candidate schedules;
- detect conflicts;
- evaluate courses against graduation and master's goals;
- model prerequisite chains;
- propose an optimized schedule.

ACTION:
- registration actions only through explicit authorization.

Never silently:

ADD COURSE
DROP COURSE
CHANGE SECTION
CONFIRM REGISTRATION
SUBMIT CONSEQUENTIAL ACADEMIC ACTION

A recommendation is not authorization.

Prefer:

RESEARCHHUB ANALYZES
→ USER REVIEWS
→ USER EXPLICITLY AUTHORIZES
→ ACTION EXECUTION LAYER PERFORMS ACTION

where such automation is technically supported and safe.

---

# 7. MOODLE

Moodle should become an important academic connector.

Potential information:

courses
announcements
lecture materials
PDFs
slides
readings
assignments
submission deadlines
quiz/exam information
teacher messages
grades/feedback where authorized

Connector strategy priority:

1. official supported API;
2. authorized institutional integration;
3. secure authenticated connector;
4. controlled browser/session automation if appropriate;
5. manual/import workflow where no clean integration exists.

Do NOT:

store university passwords casually;
commit credentials;
build brittle scraping as the default architecture;
circumvent access controls.

Researchhub should convert Moodle data into typed academic context rather than dumping
entire pages into prompts.

---

# 8. NOTION

Integrate Notion selectively.

Do not assume the entire workspace belongs in every Researchhub conversation.

Potential uses:

notes
research
project documentation
course notes
reading notes
plans
databases
task/project context

Prefer selective retrieval and typed metadata.

Researchhub should know:

WHERE INFORMATION CAME FROM
WHEN IT WAS LAST UPDATED
WHETHER IT IS SOURCE MATERIAL OR USER NOTES

A Notion note is not automatically authoritative merely because it exists.

---

# 9. ACADEMIC KNOWLEDGE MODEL

Researchhub should eventually represent entities such as:

Student
Course
Section
Instructor
Semester
Assignment
Exam
Reading
Lecture
Concept
Deadline
Grade
AcademicRequirement
Program
Application
UniversityEvent

Relationships might include:

ENROLLED_IN
TAUGHT_BY
PREREQUISITE_OF
DUE_ON
ASSESSED_BY
READING_FOR
MENTIONS
CONFLICTS_WITH
SATISFIES_REQUIREMENT
RELEVANT_TO_PROJECT
RELEVANT_TO_MASTERS_PROGRAM

Do not over-engineer ontology before concrete connector requirements exist.

But avoid reducing everything to untyped text.

---

# 10. STUDY SURFACE

Researchhub Native should eventually support an academic/study mode.

Potential structure:

CHAT
MATERIALS
LECTURES
READINGS
ASSIGNMENTS
EXAMS
CONCEPTS
PROGRESS

Example workflow:

Moodle assignment
→ Researchhub recognizes deadline
→ connects relevant lecture/slides/readings
→ connects user's notes
→ understands Calendar availability
→ proposes study plan
→ user approves calendar changes
→ Researchhub later helps study the material

This is much more valuable than a generic "summarize Moodle" integration.

---

# 11. COURSE SELECTION / MASTER'S STRATEGY

Researchhub should connect Boğaziçi course selection with the user's longer-term
academic direction:

Computational Social Science
Complexity Science
Network Science
Agent-Based Modeling
Computational Sociology
Behavioral / Experimental Social Science
Economics
AI + Social Science

Central research question:

> Under what conditions does collective behavior emerge from local interactions
> and rules?

Relevant concepts:

norms
cooperation
institutions
diffusion
polarization
identity
homophily
sanctions
trust
status
networks
emergence

Course selection should eventually reason jointly over:

GRADUATION REQUIREMENTS
+
PREREQUISITES
+
TIMETABLE
+
WORKLOAD
+
GPA RISK
+
QUANTITATIVE FOUNDATION
+
MASTER'S ADMISSIONS SIGNAL
+
RESEARCH VALUE
+
DISCORDED MIAMI VALUE

Do not optimize solely for graduation or solely for difficulty.

---

# 12. PROFESSIONAL MODE

Researchhub should also support professional context.

Examples:

internship applications
professor outreach
companies
networking
meetings
CV
cover letters
interviews
business contacts
Samplebrand
Lagrange
future ventures

Potential entity relationships:

PERSON
→ COMPANY
→ CONVERSATION
→ EMAIL
→ MEETING
→ APPLICATION
→ FOLLOW-UP
→ DOCUMENT

Example:

Professor email
+
CV version
+
research interest
+
Calendar
+
previous correspondence

→ Researchhub prepares a contextually accurate follow-up draft.

But again:

DRAFT ≠ SEND.

---

# 13. PERSONAL MODE

Researchhub should eventually support ordinary personal assistance as well.

Potential domains:

calendar
tasks
reminders
travel
places
documents
plans
routines
deadlines
personal projects

Keep distinctions such as:

KNOWN FACT
SCHEDULED EVENT
TASK
PLAN
SUGGESTION
INFERENCE

Do not collapse them into one memory blob.

---

# 14. CROSS-SYSTEM REASONING

The main value is not individual connectors.

It is controlled composition.

Example:

Gmail:
"Professor moved presentation to Tuesday."

Moodle:
presentation requirements.

Google Calendar:
existing Tuesday meeting.

Academic Calendar:
exam week starts Wednesday.

Notion:
presentation notes.

Researchhub may derive:

"There is now a scheduling conflict and preparation time is compressed."

That conclusion must retain provenance to the underlying sources.

---

# 15. CONTEXT ROUTING > GIANT PROMPTS

Do NOT solve integration by dumping:

all Gmail
+
all Moodle
+
all Notion
+
all Calendar
+
all Researchhub memory

into every model call.

Prefer:

USER QUERY
→ INTENT
→ DOMAIN ROUTING
→ AUTHORIZATION
→ RELEVANT SOURCE RETRIEVAL
→ MINIMAL CONTEXT
→ MODEL
→ PROVENANCE-AWARE RESPONSE

Context routing is more important than model routing.

---

# 16. CONNECTOR ARCHITECTURE

Prefer typed connectors.

Conceptually:

Connector
  discover()
  search()
  fetch()
  subscribe()
  proposeAction()
  executeAuthorizedAction()

Do not require every connector to implement every capability.

Capabilities should be explicit.

Example:

Moodle:
READ-heavy

Calendar:
READ + WRITE

Registration:
READ + CONSEQUENTIAL WRITE

Email:
READ + DRAFT + SEND

Notion:
READ + possibly WRITE

Each connector should expose only what is genuinely supported.

---

# 17. READ / WRITE / EXECUTE

Canonical distinction:

READ
=
obtain information.

WRITE
=
change external information/state.

EXECUTE
=
perform consequential operational action.

Researchhub reasoning permission must never automatically imply execution permission.

Use clientapp or an equivalent authorization/execution boundary where appropriate
for consequential operations.

Researchhub decides/reasons.

Execution infrastructure performs explicitly authorized actions.

---

# 18. PRIVACY CLASSES

Future Researchhub information should support sensitivity classification such as:

PUBLIC
PERSONAL
ACADEMIC
PROFESSIONAL
BUSINESS_CONFIDENTIAL
INFRASTRUCTURE_SENSITIVE
CYBER_LAB_SENSITIVE
SECRET

Not every model/provider should automatically receive every class.

Connector authorization and model-context authorization are separate concerns.

---

# 19. SOURCE TRUTH / MEMORY / INFERENCE

Preserve a strict epistemic model.

Conceptually:

K_S = source knowledge
K_M = Researchhub memory
K_I = inference
K_P = plans / proposals

Example:

Moodle says:
"Assignment due 18 September."

That is source knowledge.

Researchhub remembers:
"User is working on the assignment."

That is memory/project state.

Researchhub concludes:
"Tonight is probably the best study window."

That is inference/recommendation.

Never represent all three as equivalent facts.

---

# 20. FRESHNESS

External systems change.

Researchhub must track freshness.

Examples:

Calendar event may change.
Moodle deadline may change.
Registration quota may change.
Email thread may receive a reply.
Notion document may be edited.
Academic calendar may be revised.

Where appropriate store:

SOURCE
FETCHED_AT
SOURCE_UPDATED_AT
VERSION / ETAG IF AVAILABLE
CONFIDENCE
FRESHNESS STATE

Do not treat cached external state as permanently true.

---

# 21. EMAIL IDENTITY

Investigate `owner@example.invalid` carefully during Researchhub connector discovery.

Determine:

- hosting/provider;
- supported APIs/protocols;
- whether it maps into Gmail or another mail provider;
- aliases;
- sending identity;
- authentication model.

Do not infer this architecture from the domain name.

Do not change DNS/MX/mail routing as part of ordinary connector discovery.

Any mail-infrastructure change requires explicit owner authorization.

---

# 22. PROACTIVE RESEARCHHUB

Later, Researchhub may become proactive.

Examples:

"Registration closes tomorrow."

"You received a reply from the professor you contacted."

"A Moodle deadline changed."

"Two calendar commitments now conflict."

"A course announcement affects tomorrow's class."

But proactive behavior must be:

permission-aware
high-signal
non-spammy
explainable
source-backed

Do not build notification spam.

---

# 23. AUTOMATION

Eventually useful recurring/conditional workflows may include:

Moodle deadline synchronization
academic-calendar deadline monitoring
important-email follow-up detection
registration-period reminders
course announcement summaries
daily/weekly academic brief
calendar conflict detection

But do not create automations merely because connectors exist.

Each automation should solve a real recurring problem.

---

# 24. NATIVE RESEARCHHUB

Long-term Researchhub should have its own native product surface across:

Windows
macOS
iPhone
Apple Watch

plus private web/operator surfaces where appropriate.

Researchhub Native is the general conversational cross-system interface.

Embedded Researchhub remains specialized inside domain applications.

Example:

Lagrange + embedded Researchhub
=
Product Intelligence specialist.

Researchhub Native
=
general assistant capable of retrieving relevant Lagrange context.

Do not duplicate the entire AI stack independently inside every product.

---

# 25. DOMAIN OWNERSHIP

Preserve domain boundaries.

LAGRANGE
owns product-domain intelligence.

PROJECT PULSE
owns project-domain intelligence.

clientapp
owns authorized capabilities/execution.

KALI / CYBER LAB
owns lab-local security reasoning.

RESEARCHHUB
owns:

cross-domain context
memory
knowledge
evidence/provenance
conversation
routing
orchestration

Do not turn Researchhub into a monolith that reimplements every domain.

---

# 26. IMPLEMENTATION ORDER AFTER LAGRANGE

When the owner authorizes Researchhub work, do not integrate everything simultaneously.

First perform:

CONNECTOR INVENTORY
+
AUTH / PERMISSION MODEL
+
DOMAIN OWNERSHIP MAP
+
SOURCE / MEMORY / INFERENCE MODEL
+
CONTEXT ROUTING DESIGN

Then choose the first vertical slice based on usefulness and implementation
quality.

A plausible early slice to investigate is:

GOOGLE CALENDAR
+
GMAIL / owner@example.invalid
+
BOĞAZİÇİ ACADEMIC CALENDAR
+
MOODLE

because together they can produce a coherent academic temporal assistant.

But this is NOT a pre-authorized implementation decision.

Inspect reality first.

---

# 27. DO NOT DO YET

During the current Lagrange mission:

DO NOT:

- implement Gmail connector;
- implement Moodle connector;
- automate registration;
- modify owner@example.invalid mail infrastructure;
- start Notion sync;
- build Google Calendar write actions;
- create the Researchhub Native app;
- restructure Lagrange around Researchhub;
- dump credentials into environment files;
- request university passwords.

Record this direction and continue Lagrange.

---

# 28. FUTURE RESEARCHHUB DISCOVERY REQUIREMENT

Once Researchhub is authorized, begin by discovering the real available integration
surfaces.

For each system produce:

SYSTEM
AUTHORITATIVE DATA
AVAILABLE API / CONNECTOR
AUTH METHOD
READ CAPABILITIES
WRITE CAPABILITIES
CONSEQUENTIAL ACTIONS
FRESHNESS MODEL
RATE LIMITS
DATA SENSITIVITY
PROVENANCE STRATEGY
RESEARCHHUB DOMAIN
RISKS
RECOMMENDED INTEGRATION LEVEL

Systems to investigate include at minimum:

- owner@example.invalid mail;
- Gmail;
- Google Calendar;
- Notion;
- Moodle;
- Boğaziçi official academic calendar;
- Boğaziçi course catalog;
- Boğaziçi registration;
- relevant Boğaziçi academic systems;
- existing Researchhub repositories/services;
- existing portfolio native applications.

Do not assume integration support.

Verify.

---

# 29. END STATE

The target is NOT:

"Chatbot with Gmail, Moodle and Calendar plugins."

The target is:

A provenance-aware personal intelligence system where the user can ask:

> What do I need to care about this week?

and Researchhub can correctly reason across:

academic calendar
+
personal calendar
+
Moodle
+
email
+
courses
+
assignments
+
projects
+
professional commitments

while knowing:

what is fact,
what is memory,
what is inference,
what is a recommendation,
what is stale,
what requires authorization,
and where every important claim came from.

That is the Researchhub standard.

---

# 30. CURRENT EXECUTION DIRECTIVE

For NOW:

Continue Lagrange / Product Intelligence under the existing Codex YOLO mission.

Do not switch scope.

Preserve this document as the canonical follow-up for the future Researchhub phase.

When Product Intelligence reaches its milestone review, surface this Researchhub
direction as part of the transition decision.

Only begin implementation after explicit owner authorization.
