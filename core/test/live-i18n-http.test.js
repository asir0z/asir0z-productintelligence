// End-to-end proof that locale localization is actually wired into the
// live JSON API (not just unit-tested against the rendering modules in
// isolation) — /v1/amazon/history, /v1/amazon/decision, /v1/amazon/compare
// all accept `locale` and, for the SAME underlying analytical result,
// return semantically equivalent EN/TR responses: every numeric, id,
// state, and confidence field is byte-identical across locales — only
// presentation-language prose differs. See rendering/live-i18n.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from '../src/server.js';
import { localizeHistoryResponse, localizeDecisionResponse } from '../src/rendering/live-i18n.js';

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-live-i18n-srv-'));
  const dbPath = join(dir, 'pi.db');
  const server = createServer({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

function post(base, route, body) {
  return fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
}

test('re-rendering a canonical response preserves evidence, values, quotes and history across EN/TR switches', async () => {
  await withServer(async (base) => {
    await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const canonical = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' });
    const original = JSON.stringify(canonical);
    const tr = localizeHistoryResponse(canonical, 'tr');
    assert.notEqual(tr.reportModel.metrics[0].label, canonical.reportModel.metrics[0].label);
    assert.notEqual(tr.metricHistory.metrics[0].label, canonical.metricHistory.metrics[0].label);
    for (let i = 0; i < canonical.reportModel.metrics.length; i++) {
      const { label: _el, reason: _er, ...enState } = canonical.reportModel.metrics[i];
      const { label: _tl, reason: _tr, ...trState } = tr.reportModel.metrics[i];
      assert.deepEqual(trState, enState, 'metric semantic state must be identical');
    }
    for (let i = 0; i < canonical.metricHistory.metrics.length; i++) {
      const { label: _el, ...enState } = canonical.metricHistory.metrics[i];
      const { label: _tl, ...trState } = tr.metricHistory.metrics[i];
      assert.deepEqual(trState, enState, 'time series must be identical');
    }
    assert.deepEqual(tr.reportModel.customerThemes, canonical.reportModel.customerThemes);
    assert.deepEqual(tr.reportModel.evidence, canonical.reportModel.evidence);
    assert.equal(JSON.stringify(canonical), original, 'localization must never mutate canonical data');
    assert.equal(localizeHistoryResponse(canonical, 'en'), canonical);
    const decision = await post(base, '/v1/amazon/decision', { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' });
    const decisionOriginal = JSON.stringify(decision);
    const decisionTr = localizeDecisionResponse(decision, 'tr');
    assert.deepEqual(decisionTr.decision.items.map(i => i.evidenceIds), decision.decision.items.map(i => i.evidenceIds));
    assert.equal(JSON.stringify(decision), decisionOriginal);
    assert.equal(localizeDecisionResponse(decision, 'en'), decision);
  });
});

test('Turkish HTTP history uses localized metric labels and missing-data reasons', async () => {
  await withServer(async (base) => {
    const tr = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1', locale: 'tr' });
    const rating = tr.reportModel.metrics.find(m => m.key === 'rating_quality');
    assert.equal(rating.label, 'Puan kalitesi');
    const missing = tr.reportModel.metrics.find(m => m.key === 'distribution_count_coverage');
    assert.equal(missing.state, 'UNAVAILABLE');
    assert.equal(missing.value, null);
    assert.doesNotMatch(missing.reason, /percentage source/);
  });
});

test('/v1/amazon/history: default locale (omitted) is unchanged English, exactly like before locale existed', async () => {
  await withServer(async (base) => {
    const body = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const complaint = body.reportModel.findings.find((f) => (f.finding_type ?? f.findingType) === 'recurring_customer_complaint');
    assert.ok(complaint);
    assert.match(complaint.claim, /^Recurring customer complaint theme/);
  });
});

test('/v1/amazon/history: locale=tr localizes reportModel.sourceMetadata.warnings, not just findings', async () => {
  // Found via a real rendered-browser TR-first walkthrough: the amber
  // "Warnings: ..." line stayed English even with locale=tr, because
  // localizeReportModel touched findings/changeSince but not warnings —
  // report-export.js already localized this same field via localizeReason.
  await withServer(async (base) => {
    const body = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1', locale: 'tr' });
    const warnings = body.reportModel.sourceMetadata.warnings;
    assert.ok(warnings.length > 0);
    assert.ok(warnings.some((w) => /güven puanı/.test(w)));
    assert.ok(!warnings.some((w) => /confidence score/.test(w)));
  });
});

test('/v1/amazon/history: locale=tr localizes finding claims while finding_type/importance/count stay identical in shape to the EN response', async () => {
  // Each HTTP call independently re-runs acquisition/analysis against the
  // fixture, so evidence ids legitimately differ run to run (honest
  // re-observation — see decide-product.test.js's temporal-integrity
  // tests) regardless of locale; this compares STRUCTURE/SHAPE across two
  // separately-fetched responses, not literal id equality. Same-object
  // numeric/id equivalence (the real "only prose changes" proof) is
  // covered at the unit level in finding-i18n.test.js, which localizes one
  // in-memory response rather than re-fetching.
  await withServer(async (base) => {
    const en = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const tr = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1', locale: 'tr' });

    assert.equal(en.reportModel.findings.length, tr.reportModel.findings.length);
    for (let i = 0; i < en.reportModel.findings.length; i += 1) {
      const ef = en.reportModel.findings[i];
      const tf = tr.reportModel.findings[i];
      assert.equal(tf.finding_type ?? tf.findingType, ef.finding_type ?? ef.findingType);
      assert.equal((tf.evidence_ids ?? tf.evidenceIds).length, (ef.evidence_ids ?? ef.evidenceIds).length);
      assert.equal(tf.importance, ef.importance);
    }
    const enComplaint = en.reportModel.findings.find((f) => (f.finding_type ?? f.findingType) === 'recurring_customer_complaint');
    const trComplaint = tr.reportModel.findings.find((f) => (f.finding_type ?? f.findingType) === 'recurring_customer_complaint');
    assert.notEqual(trComplaint.claim, enComplaint.claim);
    assert.match(trComplaint.claim, /Tekrarlayan müşteri şikayeti/);
    assert.match(trComplaint.claim, /packaging/); // theme name still verbatim in TR

    // the actual metric NUMBERS (not ids) are identical — same fixture, same analysis
    const enRating = en.reportModel.metrics.find((m) => m.key === 'rating_quality');
    const trRating = tr.reportModel.metrics.find((m) => m.key === 'rating_quality');
    assert.equal(trRating.value.rating, enRating.value.rating);
  });
});

test('/v1/amazon/decision: locale=tr produces the SAME confidence/evidenceIds/sourceDomains/analytical-state as EN — only prose differs', async () => {
  await withServer(async (base) => {
    const reqBody = {
      asin: 'B0FIXTURE1',
      fixtureKey: 'capture_1',
      competitorInputs: ['B0COMPETE1'],
      competitorFixtureKeys: ['competitor_mug'],
    };
    const en = await post(base, '/v1/amazon/decision', reqBody);
    const tr = await post(base, '/v1/amazon/decision', { ...reqBody, locale: 'tr' });

    assert.equal(en.decision.items.length, tr.decision.items.length);
    assert.ok(en.decision.items.length >= 1);
    for (let i = 0; i < en.decision.items.length; i += 1) {
      const ei = en.decision.items[i];
      const ti = tr.decision.items[i];
      assert.equal(ti.confidence, ei.confidence);
      assert.equal(ti.evidenceIds.length, ei.evidenceIds.length);
      assert.deepEqual(ti.sourceDomains, ei.sourceDomains);
      assert.equal(ti.messageKey, ei.messageKey);
    }

    const highItem = en.decision.items.find((i) => i.confidence === 'HIGH');
    const highItemTr = tr.decision.items.find((i) => i.confidence === 'HIGH');
    assert.ok(highItem && highItemTr);
    assert.notEqual(highItemTr.context, highItem.context);
    assert.match(highItemTr.context, /Demo Mass-Market Ceramic Mug/); // competitor product name verbatim
    assert.doesNotMatch(highItemTr.context, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); // still no raw ids

    // the comparison the decision is grounded in carries the same numbers
    // (gap/scalarValue are derived purely from fixture data, so identical
    // across independently-fetched runs; leaderSubjectId/evidenceIds are
    // real per-run ids and only their PRESENCE/shape is asserted here).
    assert.equal(tr.comparison.dimensions.length, en.comparison.dimensions.length);
    for (let i = 0; i < en.comparison.dimensions.length; i += 1) {
      assert.equal(Boolean(tr.comparison.dimensions[i].leaderSubjectId), Boolean(en.comparison.dimensions[i].leaderSubjectId));
      assert.equal(tr.comparison.dimensions[i].gap, en.comparison.dimensions[i].gap);
      assert.equal(tr.comparison.dimensions[i].values.length, en.comparison.dimensions[i].values.length);
      for (let j = 0; j < en.comparison.dimensions[i].values.length; j += 1) {
        assert.equal(tr.comparison.dimensions[i].values[j].scalarValue, en.comparison.dimensions[i].values[j].scalarValue);
        assert.equal(tr.comparison.dimensions[i].values[j].label, en.comparison.dimensions[i].values[j].label);
      }
    }
  });
});

test('/v1/amazon/decision: an unrecognized locale value degrades to English, never throws or produces a blank field', async () => {
  await withServer(async (base) => {
    const body = await post(base, '/v1/amazon/decision', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1', locale: 'fr' });
    assert.ok(body.decision.items.length >= 1);
    assert.ok(body.decision.items[0].observation.length > 0);
  });
});

test('/v1/amazon/compare: locale=tr localizes dimension observation/implication/label while leader/gap/values stay identical to EN', async () => {
  await withServer(async (base) => {
    const reqBody = { inputs: ['B0FIXTURE1', 'B0COMPETE1'], fixtureKeys: ['capture_1', 'competitor_mug'] };
    const en = await post(base, '/v1/amazon/compare', reqBody);
    const tr = await post(base, '/v1/amazon/compare', { ...reqBody, locale: 'tr' });

    assert.equal(en.comparison.dimensions.length, tr.comparison.dimensions.length);
    for (let i = 0; i < en.comparison.dimensions.length; i += 1) {
      const ed = en.comparison.dimensions[i];
      const td = tr.comparison.dimensions[i];
      assert.equal(td.key, ed.key);
      assert.equal(td.state, ed.state);
      assert.equal(Boolean(td.leaderSubjectId), Boolean(ed.leaderSubjectId));
      assert.equal(td.gap, ed.gap);
      assert.equal(td.values.length, ed.values.length);
      for (let j = 0; j < ed.values.length; j += 1) {
        assert.equal(td.values[j].scalarValue, ed.values[j].scalarValue);
        assert.equal(td.values[j].label, ed.values[j].label); // real product label, identical across locales
      }
      if (ed.implication !== null) assert.notEqual(td.implication, ed.implication);
    }
    // real product labels (not ids) are preserved verbatim, never translated
    assert.deepEqual(
      tr.subjects.map((s) => s.label),
      en.subjects.map((s) => s.label)
    );
  });
});
