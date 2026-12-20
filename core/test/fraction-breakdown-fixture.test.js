import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAmazonReport } from '../src/application/run-amazon-report.js';

// End-to-end regression for the fraction-scale starsBreakdown seen on a real
// junglee/amazon-crawler capture (2026-10-03). raw-product-fraction-breakdown.json
// is raw-product.json with only starsBreakdown rewritten as 0-1 fractions, so
// the whole pipeline (normalize -> persist -> analyze -> report) must produce
// the same metrics and findings for both. Offline: fixture source, disposable DB.
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, 'fixtures', 'amazon');

async function report(file) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-fraction-'));
  try {
    const result = await runAmazonReport({
      input: 'B0FIXTURE1',
      fixturePath: join(FIXTURES, file),
      dbPath: join(dir, 'test.db'),
      requestSource: 'cli',
      apifyToken: null,
      eventSink: () => {},
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    return result.report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Wall-clock fields (when each run recorded its observation) legitimately
// differ between two runs; everything else must match exactly.
const WALL_CLOCK = new Set(['observedAt', 'ageHours']);
const stable = (value) => JSON.stringify(value, (k, v) => (WALL_CLOCK.has(k) ? undefined : v));
const metricView = (r) => Object.fromEntries(r.metrics.map((m) => [m.key, [m.state, stable(m.value)]]));
const findingView = (r) => r.findings.map((f) => [f.findingType ?? f.type, f.severity, f.claim]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test('fixture differs from raw-product.json only in the fraction-scale starsBreakdown', () => {
  const percent = JSON.parse(readFileSync(join(FIXTURES, 'raw-product.json'), 'utf8'));
  const frac = JSON.parse(readFileSync(join(FIXTURES, 'raw-product-fraction-breakdown.json'), 'utf8'));
  const strip = ({ starsBreakdown, _fixture_note, ...rest }) => rest;
  assert.deepEqual(strip(frac), strip(percent));
  const total = Object.values(frac.starsBreakdown).reduce((sum, v) => sum + v, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
  for (const [k, v] of Object.entries(frac.starsBreakdown)) assert.ok(Math.abs(v * 100 - percent.starsBreakdown[k]) < 1e-9);
});

test('fraction and percent captures yield identical metrics and findings through the full pipeline', async () => {
  const fromPercent = await report('raw-product.json');
  const fromFraction = await report('raw-product-fraction-breakdown.json');
  assert.deepEqual(metricView(fromFraction), metricView(fromPercent));
  assert.deepEqual(findingView(fromFraction), findingView(fromPercent));
  for (const key of ['rating_polarization', 'customer_satisfaction', 'rating_distribution_consistency']) {
    assert.notEqual(metricView(fromFraction)[key][0], 'UNAVAILABLE', key);
  }
});
