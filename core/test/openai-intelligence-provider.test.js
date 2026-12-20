import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createOpenAiIntelligenceProvider } from '../src/intelligence/openai-intelligence-provider.js';

function mockResponse({ status = 200, content }) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return { choices: [{ message: { content } }] };
    },
  };
}

function recordingFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

const CONTEXT = {
  identity: { platform: 'amazon', externalId: 'B0FIXTURE1' },
  metrics: [{ key: 'rating_quality', label: 'Rating quality', state: 'AVAILABLE', value: { rating: 4.6, tier: 'excellent' } }],
  findings: [{ id: 'f1', finding_type: 'notable_discount', claim: '20% off', importance: 'LOW' }],
  customerThemes: [{ theme: 'packaging', sentiment: 'negative', quotes: ['box arrived crushed'], evidenceId: 'e-theme-1' }],
};

test('missing API key throws without making any network call', async () => {
  const originalKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const fetchImpl = recordingFetch(() => mockResponse({ content: '{"insights":[]}' }));
    const provider = createOpenAiIntelligenceProvider({ apiKey: null, fetchImpl });

    await assert.rejects(() => provider.analyze(CONTEXT), /OPENAI_API_KEY is not configured/);
    assert.equal(fetchImpl.calls.length, 0);
  } finally {
    if (originalKey !== undefined) {
      process.env.OPENAI_API_KEY = originalKey;
    }
  }
});

test('sends an evidence-grounded prompt and never leaks the bearer token in a thrown error', async () => {
  const fetchImpl = recordingFetch((url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    const body = JSON.parse(options.body);
    const userPayload = JSON.parse(body.messages[1].content);
    assert.equal(userPayload.identity.externalId, 'B0FIXTURE1');
    assert.equal(userPayload.metrics[0].key, 'rating_quality');
    assert.equal(userPayload.customerThemes[0].theme, 'packaging');
    return mockResponse({ content: '{"insights":[]}' });
  });
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  const result = await provider.analyze(CONTEXT);
  assert.deepEqual(result, { insights: [] });
});

// Assert the contract actually sent to the provider, not source-code text.
// These tests prove instruction coverage, not that a model will obey it.
for (const { name, safeguards } of [
  { name: 'pricing observations do not establish commercial outcomes', safeguards: [
    /a current price, price change, competitor price, discount, or price-related metric does NOT by itself prove pricing strategy effectiveness, conversion impact, demand impact, revenue impact, or customer willingness to pay/,
    /Such conclusions require direct supporting evidence in the supplied context, which you must cite/,
    /Without that evidence, describe only the observed price fact or explicitly state that the commercial outcome is unknown/,
    /do not present an uncertain hypothesis as an established effect/,
  ] },
  { name: 'source recency does not establish current product accuracy', safeguards: [
    /a recent capture, snapshot, or source timestamp does NOT by itself prove that underlying product information is current, seller data is accurate, marketplace state has not changed, or information remains valid now/,
    /You may describe source\/capture recency when supported by the supplied evidence, limited to its observation\/analysis time/,
    /Do not upgrade source recency into product-state certainty/,
    /claims of current accuracy or continued validity require direct supporting evidence in the supplied context, which you must cite/,
    /Otherwise preserve uncertainty about the current product state/,
  ] },
]) {
  test(`prompt contract: ${name}`, async () => {
    const fetchImpl = recordingFetch((_url, options) => {
      const body = JSON.parse(options.body);
      const system = body.messages.find(message => message.role === 'system').content;
      for (const safeguard of safeguards) assert.match(system, safeguard);
      return mockResponse({ content: '{"insights":[]}' });
    });
    const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });
    assert.deepEqual(await provider.analyze(CONTEXT), { insights: [] });
    assert.equal(fetchImpl.calls.length, 1); // Stub only; no real HTTP request.
  });
}

test('parses insights, defaults tier to INFERRED, accepts RECOMMENDED explicitly', async () => {
  const content = JSON.stringify({
    insights: [
      { summary: 'Packaging is a recurring complaint.', relatedThemeEvidenceIds: ['e-theme-1'] },
      { summary: 'Consider reinforcing the box.', tier: 'RECOMMENDED', confidence: 0.7 },
    ],
  });
  const fetchImpl = recordingFetch(() => mockResponse({ content }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  const { insights } = await provider.analyze(CONTEXT);
  assert.equal(insights.length, 2);
  assert.equal(insights[0].tier, 'INFERRED');
  assert.deepEqual(insights[0].relatedThemeEvidenceIds, ['e-theme-1']);
  assert.equal(insights[1].tier, 'RECOMMENDED');
  assert.equal(insights[1].confidence, 0.7);
  assert.equal(insights.every((i) => i.provider === 'openai'), true);
});

test('drops insights with an empty/missing summary rather than fabricating one', async () => {
  const content = JSON.stringify({ insights: [{ summary: '' }, { relatedMetricKeys: ['x'] }, { summary: 'kept' }] });
  const fetchImpl = recordingFetch(() => mockResponse({ content }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  const { insights } = await provider.analyze(CONTEXT);
  assert.equal(insights.length, 1);
  assert.equal(insights[0].summary, 'kept');
});

test('caps insight count at maxInsights', async () => {
  const content = JSON.stringify({ insights: Array.from({ length: 20 }, (_, i) => ({ summary: `insight ${i}` })) });
  const fetchImpl = recordingFetch(() => mockResponse({ content }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl, maxInsights: 3 });

  const { insights } = await provider.analyze(CONTEXT);
  assert.equal(insights.length, 3);
});

test('non-2xx HTTP status throws a clean error', async () => {
  const fetchImpl = recordingFetch(() => ({ status: 401, ok: false, async json() { return {}; } }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  await assert.rejects(() => provider.analyze(CONTEXT), /openai returned HTTP 401/);
});

test('malformed JSON content throws a clean error instead of crashing', async () => {
  const fetchImpl = recordingFetch(() => mockResponse({ content: 'not json' }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  await assert.rejects(() => provider.analyze(CONTEXT), /non-JSON content/);
});

test('network failure throws without exposing the request body/token', async () => {
  const fetchImpl = async () => {
    throw new Error('ECONNRESET');
  };
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  await assert.rejects(() => provider.analyze(CONTEXT), (err) => {
    assert.match(err.message, /openai request failed: ECONNRESET/);
    assert.doesNotMatch(err.message, /test-key/);
    return true;
  });
});

test('a request that never resolves is aborted by timeoutMs and throws, never hangs the caller forever', async () => {
  // Mimics real fetch's abort contract: reject when the passed signal fires,
  // otherwise never resolve on its own — proving analyze() actually bounds
  // on timeoutMs rather than depending on the remote server to behave.
  const fetchImpl = (url, options) =>
    new Promise((_resolve, reject) => {
      // AbortSignal.timeout() uses an unref'd timer. A real fetch holds a
      // socket that keeps the event loop alive; this mock holds nothing, so
      // on Node 22 node:test sees an empty loop and cancels the file. Keep a
      // ref'd handle until the abort fires.
      const keepAlive = setInterval(() => {}, 1000);
      options.signal.addEventListener('abort', () => {
        clearInterval(keepAlive);
        reject(new Error('The operation was aborted'));
      });
    });
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl, timeoutMs: 20 });

  const start = Date.now();
  await assert.rejects(() => provider.analyze(CONTEXT), /openai request failed/);
  assert.ok(Date.now() - start < 2000, 'must abort near timeoutMs, not hang');
});

test('an unrecognized/unexpected tier value from the provider falls back to INFERRED, never crashes', async () => {
  const content = JSON.stringify({ insights: [{ summary: 'x', tier: 'CATASTROPHIC' }, { summary: 'y', tier: 42 }] });
  const fetchImpl = recordingFetch(() => mockResponse({ content }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  const { insights } = await provider.analyze(CONTEXT);
  assert.equal(insights.length, 2);
  assert.ok(insights.every((i) => i.tier === 'INFERRED'));
});

test('non-ASCII / Turkish content in a summary passes through untouched', async () => {
  const summary = 'Şikayetler ambalajla ilgili — müşteriler kırık kapak bildiriyor. 📦';
  const content = JSON.stringify({ insights: [{ summary }] });
  const fetchImpl = recordingFetch(() => mockResponse({ content }));
  const provider = createOpenAiIntelligenceProvider({ apiKey: 'test-key', fetchImpl });

  const { insights } = await provider.analyze(CONTEXT);
  assert.equal(insights[0].summary, summary);
});
