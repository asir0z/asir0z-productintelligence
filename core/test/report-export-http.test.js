import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from '../src/server.js';
import { initDb } from '../src/persistence/db.js';

async function post(base, route, body) {
  const response = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.text();
  assert.equal(response.status, 200, `${route}: ${payload}`);
  return { response, payload };
}

function persistenceCounts(dbPath) {
  const db = initDb(dbPath);
  try {
    return {
      snapshots: db.prepare('SELECT COUNT(*) AS n FROM snapshots').get().n,
      analyses: db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n,
    };
  } finally {
    db.close();
  }
}

test('report export uses real HTTP decision data and final printable HTML without persistence writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-real-export-'));
  const dbPath = join(dir, 'pi.db');
  const server = createServer({ dbPath, allowNewRun: true, apifyToken: null });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    await post(base, '/v1/amazon/report', { asin: 'B012345678', fixtureKey: 'capture_1' });
    await post(base, '/v1/amazon/report', { asin: 'B012345678', fixtureKey: 'capture_3' });
    const history = JSON.parse((await post(base, '/v1/amazon/history', {
      asin: 'B012345678', fixtureKey: 'capture_3', locale: 'en',
    })).payload);
    const decision = JSON.parse((await post(base, '/v1/amazon/decision', {
      asin: 'B012345678',
      fixtureKey: 'capture_3',
      competitorInputs: ['B0COMPETE1'],
      competitorFixtureKeys: ['competitor_mug'],
      locale: 'en',
    })).payload);

    assert.ok(decision.evidence && Object.keys(decision.evidence).length > 0, 'runtime decision response must carry resolvable evidence');
    assert.equal(decision.comparison.subjects[1].label, 'Demo Mass-Market Ceramic Mug');

    const competitorBundle = { ...history, decision };
    const beforeExport = persistenceCounts(dbPath);
    const plainHtml = (await post(base, '/v1/amazon/export', {
      format: 'html', locale: 'en', report: history,
    })).payload;
    const competitorHtml = (await post(base, '/v1/amazon/export', {
      format: 'html', locale: 'en', report: competitorBundle,
    })).payload;
    const turkishHtml = (await post(base, '/v1/amazon/export', {
      format: 'html', locale: 'tr', report: competitorBundle,
    })).payload;

    assert.deepEqual(persistenceCounts(dbPath), beforeExport, 'export must create zero snapshots and zero analyses');
    assert.notEqual(plainHtml, competitorHtml, 'plain and competitor artifacts must differ');
    assert.doesNotMatch(plainHtml, /Competitor Comparison|Demo Mass-Market Ceramic Mug/);

    for (const expected of [
      'Voice of Customer', 'crushed in transit', 'cracked lid', 'handmade finish',
      'packaging', 'handmade look', 'Lagrange Assessment', 'confidence',
      'WEAKNESS', 'Expected outcome:', 'Verify with:', 'Customer review theme coverage', 'Customer satisfaction',
      'Recommendation:', 'knowledge gaps', 'next best information',
      'Demo Mass-Market Ceramic Mug', '31.9', '12.99', '4.6',
      '402', '3800', 'History', 'Evidence:',
    ]) {
      assert.ok(competitorHtml.toLowerCase().includes(expected.toLowerCase()), `competitor HTML missing ${expected}`);
    }
    assert.match(competitorHtml, /Customer satisfaction[\s\S]*79%/);
    assert.match(competitorHtml, /Competitor Comparison[\s\S]*(price|rating|review|satisfaction)/i);
    assert.match(competitorHtml, /Customer satisfaction<\/th><td>82% → 86% \(up, below the materiality threshold\)/);
    assert.doesNotMatch(competitorHtml, /82% → 86% \(flat\)/);
    assert.match(competitorHtml, /Rating distribution: 1★ 3% · 2★ 4% · 3★ 7% · 4★ 16% · 5★ 70%/);
    assert.doesNotMatch(competitorHtml, /schemaVersion|&quot;stars&quot;|\{"stars"/);
    assert.doesNotMatch(competitorHtml, /damaged\.\./);
    assert.ok(competitorHtml.includes('&quot;Arrived with a cracked lid, packaging was too thin.&quot;'), 'actual review quote changed');
    assert.match(competitorHtml, /Source: third_party_provider/);
    assert.match(competitorHtml, /Observed: 20/);
    assert.doesNotMatch(competitorHtml, />decision\.[^<]+</);

    for (const expected of [
      'Müşteri yorumları', 'Lagrange Değerlendirmesi', 'Rakip Karşılaştırması',
      'ZAYIFLIK', 'Beklenen sonuç:', 'Şununla doğrula:',
      'Öneri:', 'bilgi boşlukları', 'sonraki en iyi bilgi', 'Geçmiş', 'Puan dağılımı:',
      'Kaynak: third_party_provider', 'Gözlem zamanı:',
    ]) {
      assert.ok(turkishHtml.toLocaleLowerCase('tr').includes(expected.toLocaleLowerCase('tr')), `TR HTML missing ${expected}`);
    }
    assert.doesNotMatch(turkishHtml, />decision\.[^<]+</);

    // V4 backward compatibility test
    const v4DecisionPayload = {
      ...decision,
      decision: {
        items: [{
          id: 'v4-1',
          classification: null,
          observation: 'A legacy observation.',
          evidenceIds: [],
          confidence: 'LOW',
          opportunity: 'A legacy recommendation.',
        }]
      }
    };
    const v4Bundle = { ...history, decision: v4DecisionPayload };
    const v4Html = (await post(base, '/v1/amazon/export', {
      format: 'html', locale: 'en', report: v4Bundle,
    })).payload;

    assert.ok(v4Html.includes('A legacy observation.'));
    assert.ok(v4Html.includes('A legacy recommendation.'));
    assert.doesNotMatch(v4Html, /\[undefined\]|\[null\]/);
    assert.doesNotMatch(v4Html, /Expected outcome:/);
    assert.doesNotMatch(v4Html, /Verify with:/);

    // V5 explicit coverage for remaining classifications
    for (const classification of ['THREAT', 'ADVANTAGE', 'OPPORTUNITY']) {
      const explicitBundle = {
        ...history,
        decision: {
          ...decision,
          decision: {
            items: [{
              id: `v5-${classification}`,
              classification,
              observation: `An observation for ${classification}.`,
              evidenceIds: [],
              confidence: 'HIGH',
              opportunity: 'A recommendation.',
              expectedOutcome: 'A positive result.',
              verificationMetricKeys: ['price_observation']
            }]
          }
        }
      };
      const explicitHtml = (await post(base, '/v1/amazon/export', {
        format: 'html', locale: 'en', report: explicitBundle,
      })).payload;
      assert.ok(explicitHtml.includes(classification), `Must render ${classification}`);
      assert.ok(explicitHtml.includes('Expected outcome: A positive result.'));
      assert.ok(explicitHtml.includes('Verify with: Price'));
      assert.doesNotMatch(explicitHtml, /\[undefined\]|\[null\]/);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
