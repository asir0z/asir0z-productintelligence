#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const base = process.env.PI_CORE_BASE_URL ?? 'http://127.0.0.1:8890';
const outputDir = resolve(process.env.LAGRANGE_V3_OUTPUT_DIR ?? '.');

async function post(route, body, asJson = true) {
  const response = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${route} returned ${response.status}: ${text}`);
  return asJson ? JSON.parse(text) : text;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

await post('/v1/amazon/report', { asin: 'B012345678', fixtureKey: 'capture_1' });
await post('/v1/amazon/report', { asin: 'B012345678', fixtureKey: 'capture_3' });
const history = await post('/v1/amazon/history', {
  asin: 'B012345678', fixtureKey: 'capture_3', locale: 'en',
});
const decision = await post('/v1/amazon/decision', {
  asin: 'B012345678',
  fixtureKey: 'capture_3',
  competitorInputs: ['B0COMPETE1'],
  competitorFixtureKeys: ['competitor_mug'],
  locale: 'en',
});
const competitorBundle = { ...history, decision };

const artifacts = [
  ['lagrange_full_EN_v3.html', 'en', history],
  ['lagrange_full_TR_v3.html', 'tr', competitorBundle],
  ['lagrange_full_Competitor_v3.html', 'en', competitorBundle],
];
const result = {};
for (const [filename, locale, report] of artifacts) {
  const html = await post('/v1/amazon/export', { format: 'html', locale, report }, false);
  const path = resolve(outputDir, filename);
  await writeFile(path, html, 'utf8');
  result[filename] = { path, bytes: Buffer.byteLength(html), sha256: sha256(html) };
}
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
