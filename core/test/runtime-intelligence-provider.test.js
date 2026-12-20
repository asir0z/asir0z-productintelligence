import test from 'node:test';
import assert from 'node:assert/strict';

import { createRuntimeIntelligenceProvider } from '../src/application/runtime.js';

test('runtime intelligence defaults to deterministic mode', () => {
  assert.equal(
    createRuntimeIntelligenceProvider(),
    undefined
  );
});

test('API key alone does not enable OpenAI', () => {
  assert.equal(
    createRuntimeIntelligenceProvider({
      apiKey: 'fake-key',
    }),
    undefined
  );
});

test('explicit OpenAI mode requires an API key', () => {
  assert.throws(
    () =>
      createRuntimeIntelligenceProvider({
        mode: 'openai',
      }),
    /requires OPENAI_API_KEY/
  );
});

test('explicit OpenAI mode creates the OpenAI provider', () => {
  const provider =
    createRuntimeIntelligenceProvider({
      mode: 'openai',
      apiKey: 'fake-key',
      model: 'gpt-4o-mini',
    });

  assert.equal(provider.name, 'openai');
  assert.equal(typeof provider.analyze, 'function');
});

test('unknown provider mode fails closed', () => {
  assert.throws(
    () =>
      createRuntimeIntelligenceProvider({
        mode: 'garbage',
        apiKey: 'fake-key',
      }),
    /unsupported PI_INTELLIGENCE_PROVIDER/
  );
});
