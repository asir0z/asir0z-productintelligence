// Provider-neutral intelligence contract. No provider (OpenAI, Claude,
// Ollama, Gemini, ...) is named or imported anywhere in application logic —
// a provider is a plain object injected by the caller, exactly like
// connectors/marketplace-connector.js's `source` injection pattern.
//
// An IntelligenceProvider is a plain object with:
//
//   name              -> a short identifier string (e.g. 'null', 'openai')
//   analyze(context)  -> Promise<{ insights: IntelligenceInsight[] }>
//
// context passed to analyze(): { identity, listing, metrics, findings }
// — canonical evidence-derived state only, never raw credentials.
//
// Contract rule: an insight is synthesis/interpretation LAYERED ON TOP of
// canonical evidence. A provider must never mutate or overwrite the metrics/
// findings it was given — the analysis application service persists
// deterministic evidence/metrics/findings before a provider ever runs.

export function assertValidIntelligenceProvider(provider) {
  if (!provider || typeof provider !== 'object') {
    throw new Error('IntelligenceProvider must be an object');
  }
  if (typeof provider.name !== 'string' || provider.name === '') {
    throw new Error('IntelligenceProvider must declare a non-empty name');
  }
  if (typeof provider.analyze !== 'function') {
    throw new Error('IntelligenceProvider must implement analyze(context)');
  }
  return provider;
}

// A provider's own prompt/instructions are not a correctness boundary — an
// LLM can hallucinate a citation (a metric key, finding id, or theme
// evidence id that was never actually in the context it was given). This is
// the enforcement point: strip any citation that doesn't resolve to
// something genuinely present in `context`, on every insight, from every
// provider, unconditionally. An insight that cited ONLY fabricated
// references (had citations, but none survive sanitization) is dropped
// entirely — an "insight" backed by zero real evidence is not
// interpretation, it's invention, and the whole point of the OBSERVED/
// INFERRED separation is that INFERRED still has to point at something real.
// An insight with no citations at all going in (never claimed to cite
// anything) is left as-is — a genuinely holistic read isn't required to
// name one metric, and that's a softer bar than Finding's (which requires
// >=1 evidence id at construction, see domain/finding.js).
export function sanitizeInsightCitations(insights, context) {
  const validMetricKeys = new Set((context.metrics ?? []).map((m) => m.key));
  const validFindingIds = new Set((context.findings ?? []).map((f) => f.id));
  const validThemeEvidenceIds = new Set((context.customerThemes ?? []).map((t) => t.evidenceId));

  const sanitized = [];
  for (const insight of insights) {
    const rawMetricKeys = insight.relatedMetricKeys ?? [];
    const rawFindingIds = insight.relatedFindingIds ?? [];
    const rawThemeIds = insight.relatedThemeEvidenceIds ?? [];
    const hadAnyCitation = rawMetricKeys.length + rawFindingIds.length + rawThemeIds.length > 0;

    const relatedMetricKeys = rawMetricKeys.filter((k) => validMetricKeys.has(k));
    const relatedFindingIds = rawFindingIds.filter((id) => validFindingIds.has(id));
    const relatedThemeEvidenceIds = rawThemeIds.filter((id) => validThemeEvidenceIds.has(id));
    const hasSurvivingCitation = relatedMetricKeys.length + relatedFindingIds.length + relatedThemeEvidenceIds.length > 0;

    if (hadAnyCitation && !hasSurvivingCitation) continue; // every citation was fabricated

    sanitized.push({ ...insight, relatedMetricKeys, relatedFindingIds, relatedThemeEvidenceIds });
  }
  return sanitized;
}

// A provider can repeat itself — the same claim worded identically twice in
// one response — and that repetition is not a second, independent signal;
// showing it twice just makes the report look like it found more than it
// did. Dedup is strictly textual (normalized summary), not semantic: a
// provider's own wording is not a correctness boundary, and paraphrase
// detection isn't deterministic, so only exact repetition (after
// whitespace/case normalization) is unambiguous enough to collapse. Keeps
// the first occurrence's citations/tier/confidence.
export function dropDuplicateInsights(insights) {
  const seen = new Set();
  const deduped = [];
  for (const insight of insights) {
    const normalized = (insight.summary ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (normalized !== '' && seen.has(normalized)) continue;
    seen.add(normalized);
    deduped.push(insight);
  }
  return deduped;
}
