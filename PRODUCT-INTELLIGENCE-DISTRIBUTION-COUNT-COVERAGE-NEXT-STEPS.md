# Product Intelligence — Next Steps after `distribution_count_coverage`

Two stacked open PRs now:
- **#7** `core/answered-question-count` → `main` (merge first)
- **#8** `core/distribution-count-coverage` → `core/answered-question-count`
  (merge after #7; then retarget to `main` or it fast-forwards)

Both deterministic, additive, no schema/dep/web/AI change.
`core` tests: 160 (main) → 178 (#7) → 192 (#8).

## Immediate

1. Review + merge #7 into `main`.
2. Review + merge #8 (retarget base to `main` after #7 lands; GitHub
   usually does this automatically).
3. Resume slicing from the new `main`.

## Candidate next slices (pick ONE, evidence-supported, deterministic)

### A. Provenance completeness (evidence-quality family)
Per evidence row, deterministically count which provenance fields are
populated (`source_type`, `source_method`, `source_reference`,
`captured_at`, `confidence`). Emit a ratio + the missing-field surface.
Independent of the analysis-diff/history NUMERIC_TRACKS files — lower
stacking risk. Pure structural check.

### B. Bestseller-rank observation (historical-dynamics groundwork)
`category_rank` evidence is already normalized (`bestsellerRanks` →
`[{ category, rank }]`). A deterministic `category_rank_observation`
metric (lowest/primary rank as the tracked scalar, per-category list in
the value) enables rank-movement history later. Absent/malformed/valid
semantics like `answered_question_count`. Touches the NUMERIC_TRACKS
files — stack or wait for #7/#8 to land.

### C. List-price / price coherence (cross-metric consistency)
When both `price` and `list_price` are present, assert
`price <= list_price` (else flag an "impossible discount" inconsistency,
deterministic, no causation). Complements the existing `discount_relation`
metric. Small.

### D. Evidence completeness as a NEW metric (not a mutation)
As noted in the previous NEXT-STEPS: a `evidence_completeness` keyed
metric over the already-normalized evidence types, versioned separately,
leaving `data_completeness` and `EXPECTED_EVIDENCE_TYPES` untouched.

## Deferred

- Any composite "opportunity"/"winner" score — needs a fully specified,
  inspectable, weighted, sensitivity-tested methodology first (mission §9).
- Product-to-product comparison / ranking — no defined methodology yet.
- Mutating `data_completeness` / `EXPECTED_EVIDENCE_TYPES` in place — it
  rewrites existing history.

## Guardrails carried forward

Fixtures-first, deterministic-only, additive metric history + diff,
preserve unavailable gaps, no interpolation, no Researchhub/clientapp contracts,
no schema change unless architecture forces it, one slice per PR, do not
auto-merge a newly-created PR, use an explicit file list when staging
(never `git add -A`).
