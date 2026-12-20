# Product Intelligence — Next Steps after `answered_question_count`

Branch `core/answered-question-count`, PR opened for review, **not merged**.
Baseline is now `main @ d51cab6` (PR #6 merged this session).

## Immediate

1. Owner/review: merge the `answered_question_count` PR (deterministic,
   additive, no schema/dep/web/AI change, 178/178). Then `main`
   fast-forwards and the next slice branches clean.

## Candidate next slices (pick exactly one, evidence-supported, deterministic)

### A. Source completeness score (evidence-quality family)
Extend the `data_completeness` idea into an explicit, inspectable
availability score:
- add `answered_questions` (and other already-normalized types:
  `list_price`, `category_rank`, `variants`, `images`,
  `provider_review_summary`, `seller`) to a versioned expected-evidence
  set, **versioned separately** so historical analyses stay comparable
- report present/missing per type + a ratio, no weighting judgments
- carefully: changing `EXPECTED_EVIDENCE_TYPES` in place would rewrite the
  existing `data_completeness` metric's history — introduce a new keyed
  metric (`evidence_completeness`) instead, leave `data_completeness` as is.

### B. Provenance completeness (evidence-quality family)
Per evidence row, deterministically check which provenance fields are
populated (`source_type`, `source_method`, `source_reference`,
`captured_at`, `confidence`). Emit a completeness ratio + the missing-field
surface. Pure structural check, no inference.

### C. Observation age / timestamp freshness per evidence type
`source_freshness` currently only looks at the snapshot. A per-evidence-type
"age at analysis time" surface (deterministic, `hours`, no tier beyond the
existing threshold) would expose stale-vs-current evidence conflicts later.

### D. Count totals vs bucket totals (cross-metric consistency family)
When `review_count` and a `count`-unit `rating_distribution` are both
present, compare `review_count` to `representedTotal`. Emit the signed
difference and an `exact` / `mismatch` classification under an explicit
tolerance. No fraud claim — just an arithmetic reconciliation.

## Explicitly deferred

- Adding `answered_questions` to `EXPECTED_EVIDENCE_TYPES` in place — see A;
  do it as a new metric, not a mutation of `data_completeness`.
- Any composite "opportunity" score — needs a fully specified, inspectable,
  weighted, sensitivity-tested methodology first (mission §9).
- Product-to-product comparison / ranking — no defined methodology yet.

## Guardrails carried forward

Fixtures-first, deterministic-only, additive metric history + diff, preserve
unavailable gaps, no interpolation, no Researchhub/clientapp contracts, no schema
change unless architecture forces it, one slice per PR, do not auto-merge a
newly-created PR.
