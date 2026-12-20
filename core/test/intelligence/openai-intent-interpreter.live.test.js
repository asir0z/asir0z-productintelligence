import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOpenAiIntentInterpreter } from '../../src/intelligence/openai-intent-interpreter.js';

// Paid API call: runs only on explicit opt-in, like the Amazon live smoke.
// A key merely present in the shell must never make `npm test` spend money.
test('LIVE intent interpreter smoke test (opt-in: LAGRANGE_OPENAI_LIVE_TEST=1 + OPENAI_API_KEY)', async (t) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (process.env.LAGRANGE_OPENAI_LIVE_TEST !== '1' || !apiKey) {
    t.skip('live OpenAI test not opted in (LAGRANGE_OPENAI_LIVE_TEST=1) or no OPENAI_API_KEY');
    return;
  }

  const interpreter = createOpenAiIntentInterpreter({ apiKey });

  // Test 1
  const res1 = await interpreter.interpret('Müşteriler en çok neyden şikayet ediyor?');
  assert.ok(res1.capabilities.includes('VOICE_OF_CUSTOMER'), 'Expected VOICE_OF_CUSTOMER');

  // Test 2
  const res2 = await interpreter.interpret('Rakibime göre ne yapmalıyım?');
  assert.ok(res2.capabilities.includes('COMPETITIVE_INTELLIGENCE'), 'Expected COMPETITIVE_INTELLIGENCE');
  assert.ok(res2.capabilities.includes('DECISION_INTELLIGENCE'), 'Expected DECISION_INTELLIGENCE');
  assert.equal(res2.competitorNeeded, true, 'Expected competitorNeeded to be true');

  if (res1.usage) {
    console.log('Live token usage for Test 1:', res1.usage);
  }
});
