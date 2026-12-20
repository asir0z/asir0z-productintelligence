import { createIntelligenceInsight } from '../domain/intelligence-insight.js';

const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_INSIGHTS = 8;

// The first real (non-null) IntelligenceProvider. Matches the OpenAI usage
// already established in workflows/Product_Intelligence.json's LangChain
// nodes (gpt-4o) — same provider, now behind the provider-neutral Core
// contract (see intelligence-provider.js) instead of living only in n8n.
//
// Contract discipline: analyze(context) NEVER receives raw credentials, and
// this provider never mutates the metrics/findings/customerThemes it is
// given — it only reads them to produce IntelligenceInsight rows layered on
// top. Every insight must cite the metric keys / finding ids / theme
// evidence ids it actually used; the prompt explicitly forbids introducing
// a number, price, rating, or quote that isn't already present in context.
//
// Built on Node's built-in fetch, zero new dependency — mirrors
// connectors/amazon/apify-source.js's injectable-fetchImpl pattern so tests
// never make a real network call.
export function createOpenAiIntelligenceProvider(config = {}) {
  const apiKey = config.apiKey ?? process.env.OPENAI_API_KEY ?? null;
  const model = config.model ?? DEFAULT_MODEL;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxInsights = config.maxInsights ?? DEFAULT_MAX_INSIGHTS;
  const fetchImpl = config.fetchImpl ?? fetch;
  const baseUrl = config.baseUrl ?? 'https://api.openai.com/v1/chat/completions';

  function buildPrompt(context) {
    const { identity, metrics = [], findings = [], customerThemes = [], comparison = null } = context;

    const availableMetrics = metrics
      .filter((m) => m.state === 'AVAILABLE')
      .map((m) => ({ key: m.key, label: m.label, value: m.value }));
    const findingClaims = findings.map((f) => ({
      id: f.id,
      type: f.finding_type ?? f.findingType,
      claim: f.claim,
      importance: f.importance,
    }));
    const themes = customerThemes.map((t) => ({
      theme: t.theme,
      sentiment: t.sentiment,
      quoteCount: t.quotes?.length ?? 0,
      evidenceId: t.evidenceId,
    }));

    const evidencePacket = {
      identity: identity ? { platform: identity.platform, externalId: identity.externalId } : null,
      metrics: availableMetrics,
      findings: findingClaims,
      customerThemes: themes,
      comparison: comparison ? { dimensionCount: comparison.dimensions?.length ?? 0 } : null,
    };

    const system =
      'You are a product-intelligence interpretation layer. You receive ONLY deterministic, ' +
      'already-verified evidence (metrics, findings, customer review themes). You NEVER invent a ' +
      'number, price, rating, date, or quote that is not already present in the evidence you were ' +
      'given. You NEVER state something as fact that the evidence does not support. ' +
      'Pricing: a current price, price change, competitor price, discount, or price-related metric ' +
      'does NOT by itself prove pricing strategy effectiveness, conversion impact, demand impact, ' +
      'revenue impact, or customer willingness to pay. Such conclusions require direct supporting ' +
      'evidence in the supplied context, which you must cite. Without that evidence, describe only ' +
      'the observed price fact or explicitly state that the commercial outcome is unknown; do not ' +
      'present an uncertain hypothesis as an established effect. ' +
      'Freshness: a recent capture, snapshot, or source timestamp does NOT by itself prove that ' +
      'underlying product information is current, seller data is accurate, marketplace state has ' +
      'not changed, or information remains valid now. You may describe source/capture recency ' +
      'when supported by the supplied evidence, limited to its observation/analysis time. Do not ' +
      'upgrade source recency into product-state certainty; claims of current accuracy or continued ' +
      'validity require direct supporting evidence in the supplied context, which you must cite. ' +
      'Otherwise preserve uncertainty about the current product state. Every insight ' +
      'you produce must cite the metric key(s), finding id(s), or theme evidence id(s) it is based ' +
      'on. Respond with strict JSON only, matching this shape: ' +
      '{"insights":[{"summary":"...", "tier":"INFERRED"|"RECOMMENDED", "confidence":0.0-1.0, ' +
      '"relatedMetricKeys":["..."], "relatedFindingIds":["..."], "relatedThemeEvidenceIds":["..."]}]}. ' +
      `Return at most ${maxInsights} insights. If the evidence is too sparse to say anything ` +
      'meaningful, return an empty insights array rather than guessing.';

    return {
      model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(evidencePacket) },
      ],
    };
  }

  function parseInsights(raw, providerName) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`openai provider returned non-JSON content: ${err.message}`);
    }
    const list = Array.isArray(parsed?.insights) ? parsed.insights : [];
    return list
      .filter((item) => item && typeof item.summary === 'string' && item.summary.trim() !== '')
      .slice(0, maxInsights)
      .map((item) =>
        createIntelligenceInsight({
          provider: providerName,
          summary: item.summary,
          tier: item.tier === 'RECOMMENDED' ? 'RECOMMENDED' : 'INFERRED',
          relatedMetricKeys: Array.isArray(item.relatedMetricKeys) ? item.relatedMetricKeys : [],
          relatedFindingIds: Array.isArray(item.relatedFindingIds) ? item.relatedFindingIds : [],
          relatedThemeEvidenceIds: Array.isArray(item.relatedThemeEvidenceIds) ? item.relatedThemeEvidenceIds : [],
          confidence: typeof item.confidence === 'number' ? item.confidence : null,
        })
      );
  }

  return {
    name: 'openai',

    async analyze(context) {
      if (!apiKey) {
        throw new Error('OPENAI_API_KEY is not configured — no live OpenAI request was made.');
      }

      const body = buildPrompt(context);
      let response;
      try {
        response = await fetchImpl(baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        // Never include the bearer token in an error message.
        throw new Error(`openai request failed: ${err.message}`);
      }

      if (!response.ok) {
        throw new Error(`openai returned HTTP ${response.status}`);
      }

      let payload;
      try {
        payload = await response.json();
      } catch (err) {
        throw new Error(`openai response was not valid JSON: ${err.message}`);
      }

      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        throw new Error('openai response did not contain a message content string');
      }

      return { insights: parseInsights(content, this.name) };
    },
  };
}
