// The one Core-owned block a delivery transport (the n8n Finalize PDF node,
// the Telegram caption) reads instead of re-deriving report semantics from
// reportModel internals. Pure and deterministic: derived only from an
// already-built ReportModel (see report-model.js), so it is identical for a
// fresh or a saved report and needs no provider.
//
// Boundaries:
// - identity is copied verbatim from reportModel.identity — never a
//   fallback/request value, so a delivery can never name another product.
// - title stays null when the listing had none; no score of any kind exists.
// - recommendedActions are only the provider's RECOMMENDED-tier insights
//   that still cite at least one deterministic metric/finding/theme after
//   Core's citation sanitizing (intelligence-provider.js). A caption has no
//   basis line, so an uncited recommendation is never surfaced here (the
//   full report still shows it, marked as uncited). Empty unless the
//   provider actually ran (PROVIDER_SYNTHESIS).
// - intelligence.mode is passed through so PROVIDER_UNAVAILABLE stays
//   explicit; sourceMetadata.intelligenceError is never copied.
export const DELIVERY_MAX_RECOMMENDED_ACTIONS = 3;

export function buildDeliverySummary(reportModel) {
  if (!reportModel || typeof reportModel !== 'object' || !reportModel.identity) {
    throw new Error('buildDeliverySummary requires a ReportModel');
  }
  const identity = reportModel.identity;
  const findings = Array.isArray(reportModel.findings) ? reportModel.findings : [];
  const risks = Array.isArray(reportModel.risks) ? reportModel.risks : [];
  const opportunities = Array.isArray(reportModel.opportunities) ? reportModel.opportunities : [];
  const mode = reportModel.sourceMetadata?.intelligenceMode ?? 'DETERMINISTIC_ONLY';

  const grounded =
    mode === 'PROVIDER_SYNTHESIS'
      ? (Array.isArray(reportModel.intelligenceInsights) ? reportModel.intelligenceInsights : []).filter(
          (insight) =>
            insight?.tier === 'RECOMMENDED' &&
            typeof insight.summary === 'string' &&
            insight.summary !== '' &&
            citationCount(insight) > 0
        )
      : [];

  return {
    identity: {
      platform: identity.platform ?? null,
      marketplace: identity.marketplace ?? null,
      externalId: identity.externalId ?? null,
      canonicalUrl: identity.canonicalUrl ?? null,
    },
    title: reportModel.summary?.title ?? null,
    findings: {
      total: findings.length,
      risks: risks.length,
      opportunities: opportunities.length,
    },
    intelligence: {
      mode,
      provider: reportModel.sourceMetadata?.intelligenceProvider ?? null,
    },
    recommendedActionCount: grounded.length,
    recommendedActions: grounded.slice(0, DELIVERY_MAX_RECOMMENDED_ACTIONS).map((insight) => ({
      insightId: insight.id ?? null,
      provider: insight.provider ?? null,
      summary: insight.summary,
      confidence: insight.confidence ?? null,
      relatedMetricKeys: insight.relatedMetricKeys ?? [],
      relatedFindingIds: insight.relatedFindingIds ?? [],
      relatedThemeEvidenceIds: insight.relatedThemeEvidenceIds ?? [],
    })),
    generatedAt: reportModel.generatedAt ?? null,
  };
}

function citationCount(insight) {
  return (
    (insight.relatedMetricKeys?.length ?? 0) +
    (insight.relatedFindingIds?.length ?? 0) +
    (insight.relatedThemeEvidenceIds?.length ?? 0)
  );
}
