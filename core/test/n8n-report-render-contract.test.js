import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';
import { createIntelligenceInsight } from '../src/domain/intelligence-insight.js';

// Local contract test for the repo copy of the Product Intelligence n8n
// workflow: Config -> PI Core: Acquire & Analyze (/v1/amazon/report) ->
// PI Core: Render Report (/v1/amazon/export) -> Create HTML File ->
// Gotenberg -> Finalize PDF. Drives the real HTTP boundary over loopback
// with fixture captures and runs the workflow's own Finalize PDF code
// against the real responses. No n8n, no Gotenberg, no Apify, no OpenAI —
// this proves the wiring contract only, not production acceptance.
const HERE = dirname(fileURLToPath(import.meta.url));
const wf = JSON.parse(readFileSync(join(HERE, '..', '..', 'workflows', 'Product_Intelligence.json'), 'utf8'));
const node = (name) => wf.nodes.find((n) => n.name === name);

async function withServer(options, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-n8n-contract-'));
  const server = createServer({ dbPath: join(dir, 'test.db'), allowNewRun: false, eventSink: () => {}, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

async function post(base, route, body) {
  return fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

// The exact body n8n sends: evaluates the Render node's own jsonBody
// expression (`={{ ... }}`) with n8n's $json and $('Config') stubbed.
function renderBody(acquired, locale = 'tr') {
  const expr = node('PI Core: Render Report').parameters.jsonBody.replace(/^=\{\{/, '').replace(/\}\}$/, '');
  const $ = (name) => ({ first: () => ({ json: name === 'Config' ? { report_locale: locale } : {} }) });
  return JSON.parse(new Function('$json', '$', `return (${expr});`)(acquired, $));
}

// Executes the workflow's own Finalize PDF Code-node source with n8n's
// $input / $() accessors stubbed from real boundary responses.
async function runFinalize(acquired, config) {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const nodes = { 'PI Core: Acquire & Analyze': acquired, Config: config };
  const $ = (name) => ({ first: () => ({ json: nodes[name] }) });
  const $input = { first: () => ({ json: {}, binary: { data: {} } }) };
  const [out] = await new AsyncFunction('$input', '$', node('Finalize PDF').parameters.jsCode)($input, $);
  return out.json;
}

// Evaluates the Telegram "Send PDF Report" caption expression (n8n `={{ }}`
// syntax) against a Finalize PDF output item.
const telegramWf = JSON.parse(readFileSync(join(HERE, '..', '..', 'workflows', 'Telegram_Product_Report.json'), 'utf8'));
function renderCaption(json) {
  const expr = telegramWf.nodes.find((n) => n.name === 'Send PDF Report').parameters.additionalFields.caption;
  const body = expr.replace(/^=\{\{/, '').replace(/\}\}$/, '');
  return new Function('$json', `return (${body});`)(json);
}

test('Render node posts the canonical reportModel to /v1/amazon/export and hands json.html to Create HTML File', () => {
  const render = node('PI Core: Render Report');
  assert.equal(render.type, 'n8n-nodes-base.httpRequest');
  assert.equal(render.parameters.method, 'POST');
  assert.equal(render.parameters.url, 'http://pi-core:8890/v1/amazon/export');
  assert.match(render.parameters.jsonBody, /format: 'html'/);
  assert.match(
    render.parameters.jsonBody,
    /report: \{ reportModel: \$json\.reportModel, metricHistory: \$json\.metricHistory, ratingTrajectory: \$json\.ratingTrajectory, satisfactionDrivers: \$json\.satisfactionDrivers, metricAnomalies: \$json\.metricAnomalies \}/
  );
  assert.deepEqual(render.parameters.options.response.response, { responseFormat: 'text', outputPropertyName: 'html' });
  assert.match(node('Create HTML File').parameters.jsCode, /item\.json\.html/);
});

test('no-provider mode: fixture capture renders through the canonical exporter with exact identity and no fabricated score', async () => {
  await withServer({}, async (base) => {
    const res = await post(base, '/v1/amazon/report', { input: 'https://www.amazon.com/dp/B0FIXTURE1', maxReviews: 20, requestId: 'n8n-exec-1', fixtureKey: 'capture_1' });
    assert.equal(res.status, 200);
    const acquired = await res.json();
    assert.equal(acquired.piMeta.intelligenceMode, 'DETERMINISTIC_ONLY');

    const html = await post(base, '/v1/amazon/export', renderBody(acquired));
    assert.equal(html.status, 200);
    const page = await html.text();
    assert.match(page, /^<!doctype html>/);
    assert.match(page, /<html lang="tr">/);
    assert.ok(page.includes(acquired.piMeta.identity.externalId));
    assert.doesNotMatch(page, /\{\{[a-z_]+\}\}/);
    assert.doesNotMatch(page, /Yapay zekâ yorumu/);
    assert.doesNotMatch(page, /\/100/);

    // Core owns the delivery summary; Finalize passes it through unchanged.
    const summary = acquired.deliverySummary;
    assert.equal(summary.identity.externalId, acquired.piMeta.identity.externalId);
    for (const key of ['platform', 'marketplace', 'externalId', 'canonicalUrl']) {
      assert.equal(summary.identity[key], acquired.reportModel.identity[key] ?? null, `identity.${key}`);
    }
    assert.equal(summary.title, acquired.reportModel.summary.title);
    assert.deepEqual(summary.findings, {
      total: acquired.reportModel.findings.length,
      risks: acquired.reportModel.risks.length,
      opportunities: acquired.reportModel.opportunities.length,
    });
    assert.deepEqual(summary.intelligence, { mode: 'DETERMINISTIC_ONLY', provider: 'null' });
    assert.deepEqual(summary.recommendedActions, []);

    const fin = await runFinalize(acquired, { asin: 'CONFIG-FALLBACK', chat_id: 42 });
    assert.deepEqual(fin.delivery_summary, summary);
    assert.equal(fin.file_name, `Amazon_Product_Intelligence_${summary.identity.externalId}.pdf`);
    assert.equal(fin.chat_id, 42);
    assert.ok(!('score' in fin) && !('top_actions' in fin) && !('asin' in fin), 'Finalize must not re-derive report fields');

    const caption = renderCaption(fin);
    assert.match(caption, new RegExp(`ASIN: ${summary.identity.externalId}`));
    assert.match(caption, new RegExp(`Bulgular: ${summary.findings.total} \\(risk: ${summary.findings.risks}, fırsat: ${summary.findings.opportunities}\\)`));
    assert.match(caption, /Önerilen aksiyonlar:\n—/);
    assert.doesNotMatch(caption, /Skor|\/100|null|undefined|CONFIG-FALLBACK|Yapay zekâ/);
  });
});

test('Finalize PDF refuses a response without a Core deliverySummary instead of substituting the requested ASIN', async () => {
  await assert.rejects(runFinalize({ reportModel: { identity: { externalId: 'B0FIXTURE1' } } }, { asin: 'B0OTHER000' }), /deliverySummary/);
  assert.doesNotMatch(node('Finalize PDF').parameters.jsCode, /config\.asin|intelligenceInsights|reportModel\.summary|tier ===/);
});

test('provider failure: caption states it explicitly and lists no actions', async () => {
  const provider = { name: 'broken', async analyze() { throw new Error('upstream 500 internal'); } };
  await withServer({ intelligenceProvider: provider }, async (base) => {
    const acquired = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_1' })).json();
    assert.equal(acquired.piMeta.intelligenceMode, 'PROVIDER_UNAVAILABLE');
    assert.deepEqual(acquired.deliverySummary.intelligence, { mode: 'PROVIDER_UNAVAILABLE', provider: 'broken' });
    assert.deepEqual(acquired.deliverySummary.recommendedActions, []);
    assert.doesNotMatch(JSON.stringify(acquired.deliverySummary), /upstream 500/);
    const caption = renderCaption(await runFinalize(acquired, { chat_id: 1 }));
    assert.match(caption, /Yapay zekâ yorumu bu raporda kullanılamadı\./);
    assert.match(caption, /Önerilen aksiyonlar:\n—/);
    assert.doesNotMatch(caption, /upstream 500/);
  });
});

test('provider mode: evidence-cited insights reach the PDF HTML and only grounded RECOMMENDED ones become delivery actions', async () => {
  const provider = {
    name: 'fake',
    async analyze(context) {
      return {
        insights: [
          createIntelligenceInsight({ provider: 'fake', tier: 'RECOMMENDED', summary: 'Recommend checking the price trend.', relatedMetricKeys: [context.metrics[0].key] }),
          createIntelligenceInsight({ provider: 'fake', tier: 'INFERRED', summary: 'Inferred demand signal.', relatedFindingIds: [context.findings[0].id] }),
        ],
      };
    },
  };
  await withServer({ intelligenceProvider: provider }, async (base) => {
    const acquired = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_1' })).json();
    assert.equal(acquired.piMeta.intelligenceMode, 'PROVIDER_SYNTHESIS');

    const page = await (await post(base, '/v1/amazon/export', renderBody(acquired))).text();
    assert.match(page, /Yapay zekâ yorumu/);
    assert.match(page, /\[Öneri · fake\] Recommend checking the price trend\. — dayanak: /);
    assert.match(page, /\[Çıkarım · fake\] Inferred demand signal\. — dayanak: /);

    const actions = acquired.deliverySummary.recommendedActions;
    assert.deepEqual(actions.map((a) => a.summary), ['Recommend checking the price trend.']);
    assert.equal(actions[0].provider, 'fake');
    assert.ok(actions[0].relatedMetricKeys.length > 0, 'grounding citations are kept');

    const fin = await runFinalize(acquired, {});
    assert.deepEqual(fin.delivery_summary.recommendedActions, actions);
    const caption = renderCaption(fin);
    assert.match(caption, /Önerilen aksiyonlar:\n1\. Recommend checking the price trend\./);
    assert.doesNotMatch(caption, /Inferred demand signal|Skor/);
  });
});

// --- trends + anomalies through the exact n8n Render Report body ---------------

const TREND_FIELDS = ['metricHistory', 'ratingTrajectory', 'satisfactionDrivers', 'metricAnomalies'];

test('/v1/amazon/report carries the derived trend fields; the n8n body forwards exactly reportModel + those four', async () => {
  await withServer({}, async (base) => {
    const first = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_1' })).json();
    for (const key of TREND_FIELDS) assert.equal(first[key], null, `first analysis: ${key} is null, not absent`);
    // Every pre-existing /report field is still there.
    for (const key of ['piMeta', 'metrics', 'findings', 'warnings', 'reportModel', 'deliverySummary', 'title']) assert.ok(Object.hasOwn(first, key), key);

    const second = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_3' })).json();
    for (const key of TREND_FIELDS) assert.ok(second[key] && typeof second[key] === 'object', `second analysis: ${key} present`);

    const body = renderBody(second, 'tr');
    assert.deepEqual(Object.keys(body), ['format', 'locale', 'report']);
    assert.deepEqual(Object.keys(body.report), ['reportModel', ...TREND_FIELDS]);
    for (const key of ['reportModel', ...TREND_FIELDS]) assert.deepEqual(body.report[key], second[key], `${key} forwarded unchanged`);
    // Nothing else from the /report response (raw payload, deliverySummary, piMeta ...) is sent.
    assert.ok(!('deliverySummary' in body.report) && !('piMeta' in body.report) && !('title' in body.report));
  });
});

test('n8n body -> export: HTML and TXT contain populated trajectory, history and anomaly sections (EN + TR)', async () => {
  await withServer({}, async (base) => {
    await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const acquired = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_3' })).json();
    const expected = {
      tr: { trajectory: /<h2>Puan seyri<\/h2><p>/, history: /<h2>Geçmiş<\/h2><p>/, anomalies: /<h2>Anomaliler<\/h2>/, notEmptyHistory: 'Bu ürün için en az iki analiz gerekir.' },
      en: { trajectory: /<h2>Rating trajectory<\/h2><p>/, history: /<h2>History<\/h2><p>/, anomalies: /<h2>Anomalies<\/h2>/, notEmptyHistory: 'Needs at least two analyses for this product.' },
    };
    for (const locale of ['tr', 'en']) {
      const body = renderBody(acquired, locale);
      const html = await (await post(base, '/v1/amazon/export', body)).text();
      assert.match(html, expected[locale].trajectory, `${locale}: trajectory section populated`);
      assert.match(html, expected[locale].history, `${locale}: history section populated`);
      assert.match(html, expected[locale].anomalies, `${locale}: anomalies section`);
      const historySection = html.slice(html.indexOf(locale === 'tr' ? '<h2>Geçmiş</h2>' : '<h2>History</h2>')).split('</section>')[0];
      assert.ok(!historySection.includes(expected[locale].notEmptyHistory), `${locale}: history is not the empty state`);
      // Reviews moved 246 -> 402 between the fixture captures: the review-count anomaly is in the PDF HTML.
      assert.match(html, locale === 'tr' ? /Yorum sayısında sıçrama/ : /Review count jump/);

      const txt = await (await post(base, '/v1/amazon/export', { ...body, format: 'txt' })).text();
      assert.match(txt, locale === 'tr' ? /ANOMALİLER/ : /ANOMALIES/);
      assert.match(txt, locale === 'tr' ? /PUAN SEYRİ\n-+\nSağlık: / : /RATING TRAJECTORY\n-+\nHealth: /);
    }
  });
});

test('first analysis through the n8n body: sections state insufficient history instead of fabricating trends', async () => {
  await withServer({}, async (base) => {
    const acquired = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_1' })).json();
    const body = renderBody(acquired, 'en');
    for (const key of TREND_FIELDS) assert.equal(body.report[key], null);
    const txt = await (await post(base, '/v1/amazon/export', { ...body, format: 'txt' })).text();
    assert.match(txt, /ANOMALIES\n-+\nNeeds at least two analyses for this product\./);
    assert.doesNotMatch(txt, /Review count jump|Anomalies found/);
  });
});

test('an older pi-core without the trend fields: the n8n body is exactly the former reportModel-only body, and the export is byte-identical', async () => {
  await withServer({}, async (base) => {
    await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const current = await (await post(base, '/v1/amazon/report', { input: 'B0FIXTURE1', fixtureKey: 'capture_3' })).json();
    const older = { ...current };
    for (const key of TREND_FIELDS) delete older[key];

    const body = renderBody(older, 'tr');
    assert.deepEqual(body, { format: 'html', locale: 'tr', report: { reportModel: current.reportModel } });
    for (const format of ['html', 'txt']) {
      const viaNode = await (await post(base, '/v1/amazon/export', { ...body, format })).text();
      const legacy = await (await post(base, '/v1/amazon/export', { format, locale: 'tr', report: { reportModel: current.reportModel } })).text();
      assert.equal(viaNode, legacy, `${format}: byte-identical to the former reportModel-only export`);
      assert.doesNotMatch(viaNode, /Anomaliler/);
    }
  });
});
