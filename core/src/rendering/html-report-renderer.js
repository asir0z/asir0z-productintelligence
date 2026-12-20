// Moves the *reusable* half of the legacy "Build HTML Report" n8n Code
// node's logic (template placeholder filling — escapeHtml/toList/
// toOrderedList/toParagraphs, ported faithfully) into repository code, so
// business/report-shaping logic doesn't have to live only inside an n8n
// Code node. Gotenberg invocation (HTML -> PDF) stays n8n's job — this
// module only ever returns an HTML string, never touches Gotenberg/PDF.
//
// ReportModel today carries deterministic Metrics/Findings and, only if a
// real IntelligenceProvider ran, IntelligenceInsights — it does NOT carry
// the legacy AI agents' bespoke fields (0-100 "score", Turkish executive
// summary, ranked recommendations). Rather than fabricate those, this
// renderer fills every placeholder it can honestly derive from ReportModel
// and renders an explicit "not available in this mode" notice for the rest
// — see docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md for
// the full placeholder-by-placeholder mapping and what a real
// IntelligenceProvider would need to supply to fill the remaining gaps.
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function toList(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<p>No data available.</p>';
  }
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function toOrderedList(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<p>No data available.</p>';
  }
  return `<ol>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ol>`;
}

function toParagraphs(text) {
  if (!text) return '<p>No data available.</p>';
  return String(text)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join('');
}

function metricByKey(reportModel, key) {
  return reportModel.metrics.find((m) => m.key === key) ?? null;
}

function buildExecutiveSummary(reportModel) {
  const { intelligenceInsights, summary, risks, opportunities } = reportModel;
  if (intelligenceInsights.length > 0) {
    return intelligenceInsights.map((insight) => insight.summary).join('\n\n');
  }
  return (
    `Deterministic analysis only (${reportModel.sourceMetadata.intelligenceMode}): ` +
    `${summary.availableMetricCount}/${summary.metricCount} metrics available, ` +
    `${reportModel.findings.length} finding(s) — ${risks.length} risk, ${opportunities.length} opportunity. ` +
    `No AI-authored summary in this mode.`
  );
}

// template: the report-template.html contents (caller reads the file —
// this module does no I/O). Returns { html, unresolvedPlaceholders } so a
// caller can detect/log a template drift the same way the legacy Code node
// did (unresolvedPlaceholders should always be empty for the shipped
// template).
export function renderReportModelToHtml(reportModel, template) {
  if (!reportModel || typeof reportModel !== 'object') {
    throw new Error('renderReportModelToHtml requires a ReportModel');
  }
  if (typeof template !== 'string' || template === '') {
    throw new Error('renderReportModelToHtml requires a template string');
  }

  const price = metricByKey(reportModel, 'price_observation');
  const rating = metricByKey(reportModel, 'rating_quality');
  const reviewVolume = metricByKey(reportModel, 'review_volume');
  const riskClaims = reportModel.risks.map((f) => f.claim);
  const opportunityClaims = reportModel.opportunities.map((f) => f.claim);
  const hasInsights = reportModel.intelligenceInsights.length > 0;

  const replacements = {
    '{{product_name}}': escapeHtml(reportModel.summary.title ?? '-'),
    '{{brand}}': escapeHtml(reportModel.summary.brand ?? '-'),
    '{{asin}}': escapeHtml(reportModel.identity.externalId ?? '-'),
    '{{price}}': escapeHtml(price?.state === 'AVAILABLE' ? `${price.value.amount} ${price.value.currency}` : '-'),
    '{{rating}}': escapeHtml(rating?.state === 'AVAILABLE' ? `${rating.value.rating} (${rating.value.tier})` : '-'),
    '{{review_count}}': escapeHtml(reviewVolume?.state === 'AVAILABLE' ? String(reviewVolume.value.count) : '-'),
    // No deterministic equivalent to the legacy AI agents' 0-100 score —
    // never fabricated.
    '{{score}}': '-',
    '{{executive_summary}}': toParagraphs(buildExecutiveSummary(reportModel)),
    '{{top_actions}}': toOrderedList(opportunityClaims.slice(0, 3)),
    '{{strengths}}': toList(opportunityClaims),
    '{{weaknesses}}': toList(riskClaims),
    '{{recommendations}}': hasInsights
      ? toList(reportModel.intelligenceInsights.map((insight) => insight.summary))
      : '<p>AI-authored recommendations require a configured IntelligenceProvider (deterministic-only mode today).</p>',
    '{{risks}}': toList(riskClaims),
    '{{actions}}': toOrderedList(opportunityClaims),
    '{{generated_at}}': escapeHtml(reportModel.generatedAt),
  };

  let html = template;
  for (const [placeholder, value] of Object.entries(replacements)) {
    html = html.replaceAll(placeholder, value);
  }

  const unresolvedPlaceholders = html.match(/\{\{[a-zA-Z0-9_]+\}\}/g) ?? [];
  return { html, unresolvedPlaceholders };
}
