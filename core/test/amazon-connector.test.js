import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseAmazonInput } from '../src/connectors/amazon/amazon-input.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { ConnectorError } from '../src/connectors/errors.js';
import { CAPABILITY_LEVELS } from '../src/connectors/marketplace-connector.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(HERE, 'fixtures', 'amazon');
const RAW_FIXTURE = join(FIXTURES_DIR, 'raw-product.json');
const SPARSE_FIXTURE = join(FIXTURES_DIR, 'raw-product-sparse.json');
const NORMALIZED_FIXTURE = JSON.parse(
  readFileSync(join(FIXTURES_DIR, 'normalized-product.json'), 'utf8')
);

function findEvidence(evidence, evidenceType) {
  return evidence.find((e) => e.evidenceType === evidenceType) ?? null;
}

// --- input parsing -----------------------------------------------------

test('valid ASIN parses to a stable identity, offline', () => {
  const identity = parseAmazonInput('B0DEMOASIN');
  assert.equal(identity.platform, 'amazon');
  assert.equal(identity.asin, 'B0DEMOASIN');
  assert.equal(identity.marketplace, 'UNKNOWN'); // bare ASIN carries no marketplace hint
});

test('valid Amazon URL parses ASIN and marketplace hint', () => {
  const identity = parseAmazonInput('https://www.amazon.com/Some-Product-Name/dp/B0DEMOASIN/ref=abc');
  assert.equal(identity.asin, 'B0DEMOASIN');
  assert.equal(identity.marketplace, 'US');
  assert.equal(identity.canonicalUrl, 'https://amazon.com/dp/B0DEMOASIN');
});

test('valid non-US Amazon URL derives the correct marketplace hint', () => {
  const identity = parseAmazonInput('https://www.amazon.co.uk/gp/product/B0DEMOASIN');
  assert.equal(identity.marketplace, 'UK');
});

test('Amazon.ca product URL with a slug and tracking query string parses cleanly', () => {
  // The exact shape a Lagrange owner pastes from a browser address bar.
  const identity = parseAmazonInput(
    'https://www.amazon.ca/SAMPLEBRAND-Genuine-Leather-Orthotic-Insoles/dp/B0SAMPLE02?ref_=ast_sto_dp&th=1'
  );
  assert.equal(identity.asin, 'B0SAMPLE02');
  assert.equal(identity.marketplace, 'CA');
  assert.equal(identity.canonicalUrl, 'https://amazon.ca/dp/B0SAMPLE02');
  assert.equal(identity.platform, 'amazon');
});

test('invalid input is rejected, never guessed', () => {
  assert.throws(() => parseAmazonInput('not an asin or url'), (err) => {
    assert.ok(err instanceof ConnectorError);
    assert.equal(err.code, 'INVALID_INPUT');
    return true;
  });
  assert.throws(() => parseAmazonInput('https://example.com/dp/B0DEMOASIN'), ConnectorError); // not amazon
  assert.throws(() => parseAmazonInput(''), ConnectorError);
  assert.throws(() => parseAmazonInput(null), ConnectorError);
});

// --- capability declaration ---------------------------------------------

test('connector declares capabilities using only the standard vocabulary', () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const capabilities = connector.capabilities();
  for (const level of Object.values(capabilities)) {
    assert.ok(CAPABILITY_LEVELS.includes(level));
  }
});

test('capability model matches PKG-02 discovery: raw reviews unsupported, provider summary supported', () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const capabilities = connector.capabilities();
  assert.equal(capabilities.raw_reviews, 'UNSUPPORTED');
  assert.equal(capabilities.provider_review_summary, 'SUPPORTED');
});

// --- acquisition (fixture-backed, offline) ------------------------------

test('fixture source loads the raw fixture without network access', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  assert.equal(identity.asin, 'B0FIXTURE1');
  assert.equal(rawPayload.asin, 'B0FIXTURE1');
});

// --- normalization -------------------------------------------------------

test('normalization preserves listing identity', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  const normalized = connector.normalize(rawPayload, identity);

  assert.deepEqual(normalized.listing, NORMALIZED_FIXTURE.listing);
});

test('price normalizes to structured amount + currency', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  const normalized = connector.normalize(rawPayload, identity);

  const price = findEvidence(normalized.evidence, 'price');
  assert.deepEqual(price.normalizedValue, NORMALIZED_FIXTURE.evidence.price);
  assert.deepEqual(price.rawValue, { value: 34.9, currency: 'USD' });
});

test('all evidence rows generated from the full fixture match the golden expectations', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  const normalized = connector.normalize(rawPayload, identity, { sourceReference: 'run-test/dataset-test' });

  for (const [evidenceType, expectedNormalizedValue] of Object.entries(NORMALIZED_FIXTURE.evidence)) {
    const row = findEvidence(normalized.evidence, evidenceType);
    assert.ok(row, `expected an evidence row for "${evidenceType}"`);
    assert.deepEqual(row.normalizedValue, expectedNormalizedValue, `evidenceType=${evidenceType}`);
    assert.equal(row.sourceType, 'third_party_provider');
    assert.equal(row.sourceReference, 'run-test/dataset-test');
  }
});

test('rating and review count stay UNKNOWN (null), never coerced to 0, when source data is absent/ambiguous', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(SPARSE_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0SPARSE01');
  const normalized = connector.normalize(rawPayload, identity);

  assert.equal(findEvidence(normalized.evidence, 'rating'), null); // "N/A" -> no evidence row, not 0
  assert.equal(findEvidence(normalized.evidence, 'review_count'), null);
  assert.equal(findEvidence(normalized.evidence, 'brand'), null);

  const price = findEvidence(normalized.evidence, 'price');
  assert.equal(price, null); // price was null in the source -> no row at all
});

test('answeredQuestions is source evidence, including a valid zero, but malformed data is not normalized', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const normalized = connector.normalize({ answeredQuestions: 0 }, { asin: 'B0DEMOASIN', canonicalUrl: null });
  assert.equal(findEvidence(normalized.evidence, 'answered_questions').normalizedValue, 0);

  const malformed = connector.normalize({ answeredQuestions: 'many' }, { asin: 'B0DEMOASIN', canonicalUrl: null });
  assert.equal(findEvidence(malformed.evidence, 'answered_questions').normalizedValue, null);
});

test('raw snapshot preserves the source payload verbatim', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  const normalized = connector.normalize(rawPayload, identity);

  assert.deepEqual(normalized.snapshot.rawPayload, rawPayload);
});

test('provider review summary is kept separate from raw review evidence, and reviews stay empty (SUMMARY_ONLY)', async () => {
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  const normalized = connector.normalize(rawPayload, identity);

  const summary = findEvidence(normalized.evidence, 'provider_review_summary');
  assert.ok(summary);
  assert.equal(summary.evidenceType, 'provider_review_summary');
  assert.notEqual(summary.evidenceType, 'review'); // never labeled as if it were a real review

  assert.deepEqual(normalized.reviews, []); // no Review rows fabricated from AI-summarized text
});

// --- fixture hygiene -------------------------------------------------------

test('fixtures contain no obvious credentials, tokens, or secrets', () => {
  const secretPatterns = [/apify_api_/i, /bearer\s+[a-z0-9._-]{10,}/i, /sk-[a-z0-9]{10,}/i, /"token"\s*:/i, /"apiKey"\s*:/i];
  for (const file of readdirSync(FIXTURES_DIR)) {
    if (!file.endsWith('.json')) continue;
    const content = readFileSync(join(FIXTURES_DIR, file), 'utf8');
    for (const pattern of secretPatterns) {
      assert.doesNotMatch(content, pattern, `${file} matched suspicious pattern ${pattern}`);
    }
  }
});
