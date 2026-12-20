# Evidence Revisions (supersede policy)

Status: built in the generic import boundaries; **not yet wired to any provider**. Implements the revision design in `docs/provider-selection.md` ("Sync, idempotency and revisions") without any provider-specific assumption.

| Part | Location |
|---|---|
| Policy helpers | `resolveRevisionPolicy`, `isRevisable`, `dropsObservedMeasure` in `core/src/application/import-operational-evidence.js` |
| Boundaries using it | `importOperationalEvidence`, `importStorefrontFunnelEvidence` (`revisionPolicy` option) |
| Schema | `core/src/persistence/migrations/004_evidence_supersession.sql` |
| Current-row reads | `getEvidenceByListing(listingId, { evidenceType, includeSuperseded })` in `core/src/persistence/repository.js` |
| Tests | `core/test/evidence-revision.test.js`, the supersede E2E in `core/test/e2e-operational-import.test.js`, the v3 upgrade test in `core/test/db.test.js` |

## Rules

- **Default is immutable.** Without `revisionPolicy` (local file imports, the CLI and the Amazon adapter today), a changed value for an existing key is `CONFLICTING_OBSERVATION`, as before.
- **Opt-in window.** `revisionPolicy: { revisableFrom: <ISO date or date-time> }`. A changed value supersedes the stored observation only when the observation's `periodStart >= revisableFrom`. Older periods still conflict. The caller (a provider adapter that knows when its data is provisional) chooses the window, so the generic layer encodes no provider's restatement rules.
- **Key.** Unchanged: source series + product + period, plus `measurementDefinition` for funnel. A different definition is still `INCOMPATIBLE_SOURCE_SEMANTICS` and is never a revision.
- **Same value: NOOP.** An exact re-import is skipped (`recordsSkippedIdempotent`), with no new row.
- **Append-only.** A revision writes a **new** row with `supersedes_evidence_id` set to the row it replaces. The old row is never updated or deleted. A partial unique index allows each row to be superseded at most once, so chains stay linear and auditable. `captured_at` of the new row is the revision's import time.
- **Reads see current rows only.** `getEvidenceByListing` excludes superseded rows by default, so analysis never sums a period twice. `includeSuperseded: true` returns the full audit trail, and `getEvidence(id)` still resolves any row.
- **Unknown is not zero.** A revision may change a measure (including to an observed `0`) or add a previously unknown one. It may **not** drop an observed measure to unknown; that is rejected as `CONFLICTING_OBSERVATION`.
- **Only stored rows are revisable.** Two different values for one key inside a single batch are still a conflict. The batch stays atomic: any rejection persists nothing.
- **REUSE.** A supersession changes the set of current evidence ids, so `isSavedAnalysisStale` triggers exactly one local re-analysis. No provider is called.
- **Telemetry.** Import telemetry gains `recordsSuperseded` (planned superseding writes, dry run included).
- **Contract.** `ProductIntelligenceResponse` stays v1.0 with no new fields. Superseded rows are `BUSINESS_INTERNAL` like every imported row and are never projected.

## Migration note

Migration 004 adds one nullable column and an index (`schema_version` 3 → 4). Existing rows get `NULL`, meaning they supersede nothing; this is covered by the in-place upgrade test.

## Not done (waits on the Amazon live smoke)

Wiring the Amazon Sales & Traffic sync with a window (for example, the current and previous month while Amazon marks data provisional) is Step 5 work. It needs a verified real document first; see `docs/providers/amazon-live-smoke.md`.
