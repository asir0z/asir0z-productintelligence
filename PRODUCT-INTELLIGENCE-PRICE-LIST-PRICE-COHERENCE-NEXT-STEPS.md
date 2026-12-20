# Product Intelligence — Next Steps after `price_list_price_coherence`

Branch `core/price-list-price-coherence` off clean `main @ a9e7e82`.
PR **#9** open against `main` — **not merged** (mission §11).

`core` tests: 192 (main) → 210 (this slice). Deterministic, additive,
no schema/dependency/normalizer/fixture/web/AI change.

## State of the stack

- PR #7 (`answered_question_count`) — MERGED (`808d616`).
- PR #8 (`distribution_count_coverage`) — MERGED (`a9e7e82`, base retargeted
  to `main` first, non-destructively).
- PR #9 (`price_list_price_coherence`) — OPEN, reviewable, not merged.
- Old PR #3 (`feature/pi-production-integration`, 2026-08-19) — still OPEN,
  out of scope, untouched.

## Immediate

1. Review + merge PR #9 into `main` (normal merge commit, repo convention).
2. Branch the next slice from the new `main`.

## Candidate next slices (pick ONE, evidence-supported, deterministic)

### A. Provenance completeness (evidence-quality family)
Per evidence row, deterministically count which provenance fields are
populated (`source_type` / `source_method` / `source_reference` /
`captured_at` / `confidence`) and expose the missing-field surface.
Pure structural check — no inference, no opaque score (report the raw
present/missing lists, not just a ratio). Lowest file-collision risk:
does not touch the diff/history `NUMERIC_TRACKS` files.

### B. Bestseller-rank observation (historical-dynamics groundwork)
`category_rank` evidence is already normalized (`bestsellerRanks` →
`[{ category, rank }]`). A deterministic `category_rank_observation`
metric — primary/lowest rank as the tracked scalar, per-category list in
the value, absent/malformed/valid semantics like `answered_question_count`
— enables rank-movement history later. Touches `NUMERIC_TRACKS` (now safe:
`main` is clean).

### C. `discount_relation` ⇄ `price_list_price_coherence` cross-check
Now that both exist, assert their sign agreement (a positive
`discount_relation.discountPct` must correspond to
`price_below_list_price`, etc.). Small, but arguably redundant — both
already derive from the same two rows. Lower priority.

### D. Evidence-age surface per evidence type (freshness family, mission §6-A)
`source_freshness` only looks at the snapshot. A per-evidence-type
"age at analysis time" surface (deterministic `hours`, no tier beyond the
existing threshold) would expose stale-vs-current evidence conflicts. Only
if per-row timestamps/provenance are already reliable — verify first.

## Deferred

- Any composite "opportunity"/"winner"/quality score — needs a fully
  specified, inspectable, weighted, sensitivity-tested methodology first
  (mission §7).
- Product-to-product comparison / ranking — no defined methodology yet.
- Mutating `data_completeness` / `EXPECTED_EVIDENCE_TYPES` in place — it
  rewrites existing history; introduce a new keyed metric instead.

## Guardrails carried forward

Fixtures-first, deterministic-only, additive metric history + diff,
preserve unavailable gaps, no interpolation, never collapse
missing/malformed/unavailable/zero, no Researchhub/clientapp contracts, no
schema change unless architecture forces it, one slice per PR, do not
auto-merge a newly-created PR, stage with explicit file lists (never
`git add -A`), no reset --hard / clean / force-push / history rewrite,
0 paid/live acquisition.
