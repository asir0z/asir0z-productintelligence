import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../src/server.js';
import { createOpenAiIntelligenceProvider } from '../src/intelligence/openai-intelligence-provider.js';

// Exercise both HTTP entry points with the real OpenAI adapter, a stubbed
// transport and a disposable DB. No API key or external request is needed.
for (const route of ['report', 'history']) {
  for (const outcome of ['success', 'failure', 'empty']) {
    test(`${route}: provider ${outcome} preserves persisted deterministic evidence`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'pi-http-intelligence-'));
      const dbPath = join(dir, 'test.db');
      let calls = 0;
      let context;
      const provider = createOpenAiIntelligenceProvider({
        apiKey: 'test-key',
        fetchImpl: async (_url, options) => {
          calls++;
          context = JSON.parse(JSON.parse(options.body).messages[1].content);
          // The provider must run AFTER the evidence/analysis are persisted.
          const db = new DatabaseSync(dbPath, { readOnly: true });
          try {
            assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 1);
            assert.ok(db.prepare('SELECT id FROM findings WHERE id = ?').get(context.findings[0].id));
          } finally { db.close(); }
          if (outcome === 'failure') return new Response('{}', { status: 503 });
          const insights = outcome === 'empty' ? [] : [
            { summary: 'Interpretation of captured evidence.', tier: 'INFERRED',
              relatedMetricKeys: [context.metrics[0].key, 'invented-metric'],
              relatedFindingIds: [context.findings[0].id, 'invented-finding'],
              relatedThemeEvidenceIds: [context.customerThemes[0].evidenceId, 'invented-theme'] },
            { summary: 'Invented citations must not survive.', relatedMetricKeys: ['invented-metric'] },
          ];
          return Response.json({ choices: [{ message: { content: JSON.stringify({ insights }) } }] });
        },
      });
      const server = createServer({ dbPath, allowNewRun: false, intelligenceProvider: provider, eventSink: () => {} });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const base = `http://127.0.0.1:${server.address().port}`;
      try {
        const response = await fetch(`${base}/v1/amazon/${route}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ asin: 'B0FIXTURE1', fixtureKey: 'capture_1' }),
        });
        assert.equal(response.status, 200);
        assert.equal(calls, 1);
        const body = await response.json();
        const report = body.reportModel;
        assert.ok(report.metrics.length > 0);
        assert.ok(report.findings.length > 0);
        assert.equal(report.sourceMetadata.intelligenceProvider, 'openai');
        assert.equal(body.piMeta.intelligenceMode, outcome === 'failure' ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_SYNTHESIS');
        assert.equal(report.intelligenceInsights.length, outcome === 'success' ? 1 : 0);
        if (outcome === 'success') {
          const insight = report.intelligenceInsights[0];
          assert.deepEqual(insight.relatedMetricKeys, [context.metrics[0].key]);
          assert.deepEqual(insight.relatedFindingIds, [context.findings[0].id]);
          assert.deepEqual(insight.relatedThemeEvidenceIds, [context.customerThemes[0].evidenceId]);
          const evidenceResponse = await fetch(`${base}/v1/amazon/evidence`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: insight.relatedThemeEvidenceIds[0] }),
          });
          assert.equal(evidenceResponse.status, 200);
        } else if (outcome === 'failure') {
          assert.equal(report.sourceMetadata.intelligenceError, 'openai returned HTTP 503');
        }
        if (route === 'history') assert.equal(body.history.baseline, null);
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          const analysis = db.prepare('SELECT metrics_json FROM analyses WHERE id = ?').get(body.piMeta.analysisId);
          assert.deepEqual(JSON.parse(analysis.metrics_json), report.metrics);
          const persisted = db.prepare('SELECT report_json FROM reports WHERE id = ?').get(body.piMeta.reportId);
          assert.deepEqual(JSON.parse(persisted.report_json), report);
        } finally { db.close(); }
      } finally {
        await new Promise(resolve => server.close(resolve));
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
}
