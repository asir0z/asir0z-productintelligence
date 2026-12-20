import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAmazonInput } from '../src/connectors/amazon/amazon-input.js';

// Runs the Telegram workflow's own "Extract Request" Code-node source against
// real-shaped Telegram updates. Offline: no n8n, no Telegram, no network.
const HERE = dirname(fileURLToPath(import.meta.url));
const wf = JSON.parse(readFileSync(join(HERE, '..', '..', 'workflows', 'Telegram_Product_Report.json'), 'utf8'));
const code = wf.nodes.find((n) => n.name === 'Extract Request').parameters.jsCode;

async function extract(text) {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const update = { update_id: 1, message: { message_id: 1, chat: { id: 42, type: 'private' }, from: { id: 42, username: 'owner' }, text } };
  // URL is shadowed: n8n's Code node sandbox has no WHATWG URL global.
  const [out] = await new AsyncFunction('$input', 'URL', code)({ first: () => ({ json: update }) }, undefined);
  return out.json;
}

const VALID = [
  ['B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['  b0sample01  ', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['ASIN: B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['Şunu analiz et B0SAMPLE01 lütfen', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['https://www.amazon.com/dp/B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['https://www.amazon.com/Leather-Orthopedic-Insoles-Comfortable/dp/B0SAMPLE02/ref=sr_1_1?keywords=ORTHOPEDIC&qid=1', 'B0SAMPLE02', 'https://www.amazon.com/dp/B0SAMPLE02'],
  ['https://www.amazon.com.tr/gp/product/B0SAMPLE01?th=1&psc=1', 'B0SAMPLE01', 'https://www.amazon.com.tr/dp/B0SAMPLE01'],
  ['https://amazon.co.uk/gp/aw/d/B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.co.uk/dp/B0SAMPLE01'],
  ['https://smile.amazon.de/dp/B0SAMPLE01/', 'B0SAMPLE01', 'https://www.amazon.de/dp/B0SAMPLE01'],
  ['amazon.de/dp/B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.de/dp/B0SAMPLE01'],
  ['www.amazon.com/exec/obidos/ASIN/B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['Bak: (https://www.amazon.com/dp/B0SAMPLE01).', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['https://www.amazon.com/dp/B0SAMPLE01 B0SAMPLE01', 'B0SAMPLE01', 'https://www.amazon.com/dp/B0SAMPLE01'],
  ['0306406152', '0306406152', 'https://www.amazon.com/dp/0306406152'], // ISBN-10, valid check digit
  ['https://www.amazon.com/dp/0306406152', '0306406152', 'https://www.amazon.com/dp/0306406152'],
];

for (const [text, asin, url] of VALID) {
  test(`valid: ${JSON.stringify(text)} -> ${asin}`, async () => {
    const out = await extract(text);
    assert.equal(out.valid_request, true);
    assert.equal(out.asin, asin);
    assert.equal(out.amazon_url, url);
    assert.equal(out.invalid_reason, null);
    // The URL handed to Core parses to the same ASIN under Core's own rules.
    const identity = parseAmazonInput(out.amazon_url);
    assert.equal(identity.asin, asin);
    assert.notEqual(identity.marketplace, 'UNKNOWN');
  });
}

const INVALID = [
  ['pi-acceptance', 'no_asin'], // the real regression: was parsed as ASIN "ACCEPTANCE"
  ['ACCEPTANCE', 'no_asin'],
  ['ORTHOPEDIC', 'no_asin'],
  ['merhaba nasılsın', 'no_asin'],
  ['1234567890', 'no_asin'], // 10 digits, invalid ISBN-10 check digit
  ['B0SAMPLE01X', 'no_asin'], // 11 characters
  ['XB0SAMPLE01', 'no_asin'],
  ['https://www.amazon.com/s?k=ORTHOPEDIC1', 'no_product_path'],
  ['https://www.amazon.com/Leather-Orthopedic-Insoles/', 'no_product_path'],
  ['https://www.amazon.com/dp/ORTHOPEDIC', 'invalid_asin'], // product path, but not a valid ASIN
  ['https://www.amazon.com/dp/1234567890', 'invalid_asin'], // 10 digits, bad ISBN-10 check digit
  ['https://evil.example.com/dp/B0SAMPLE01', 'not_amazon'],
  ['https://amazon.evil.com/dp/B0SAMPLE01', 'not_amazon'],
  ['https://www.amazon.com.evil.net/dp/B0SAMPLE01', 'not_amazon'],
  ['https://www.amazon.com@evil.example/dp/B0SAMPLE01', 'not_amazon'], // userinfo trick
  ['https://amzn.to/3xYzAbC', 'short_link'],
  ['https://a.co/d/abcdefg', 'short_link'],
  ['B0SAMPLE01 B0SAMPLE02', 'ambiguous'],
  ['https://www.amazon.com/dp/B0SAMPLE01 https://www.amazon.com/dp/B0SAMPLE02', 'ambiguous'],
  ['', 'no_asin'],
];

for (const [text, reason] of INVALID) {
  test(`invalid: ${JSON.stringify(text)} -> ${reason}`, async () => {
    const out = await extract(text);
    assert.equal(out.valid_request, false);
    assert.equal(out.asin, null);
    assert.equal(out.amazon_url, null);
    assert.equal(out.invalid_reason, reason);
  });
}

test('a 10-character word in an Amazon URL slug never becomes the ASIN (old parser picked "ORTHOPEDIC")', async () => {
  const out = await extract('https://www.amazon.com/Orthopedic-Insoles/dp/B0SAMPLE02?keywords=COMFORTABLE');
  assert.equal(out.asin, 'B0SAMPLE02');
});

test('a tracking-laden URL is reduced to the canonical product URL', async () => {
  const out = await extract('https://www.amazon.com/dp/B0SAMPLE01/ref=xyz?tag=affiliate-20&utm_source=tg');
  assert.equal(out.amazon_url, 'https://www.amazon.com/dp/B0SAMPLE01');
});

test('/start and /help keep their command flags and chat identity', async () => {
  for (const [text, start, help] of [['/start', true, false], ['/help', false, true]]) {
    const out = await extract(text);
    assert.equal(out.is_start_command, start);
    assert.equal(out.is_help_command, help);
    assert.equal(out.chat_id, 42);
    assert.equal(out.valid_request, false);
  }
});

test('missing message or chat id still fails loudly, as before', async () => {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await assert.rejects(new AsyncFunction('$input', code)({ first: () => ({ json: {} }) }), /Telegram mesajı bulunamadı/);
  await assert.rejects(
    new AsyncFunction('$input', code)({ first: () => ({ json: { message: { text: 'B0SAMPLE01', chat: {} } } }) }),
    /chat ID bulunamadı/
  );
});
