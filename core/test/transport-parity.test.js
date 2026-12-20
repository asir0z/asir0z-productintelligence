import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProductIntelligenceRuntime } from '../src/application/runtime.js';

test('createProductIntelligenceRuntime unifies config for transport parity', () => {
  const ogDb = process.env.PI_DB_PATH;
  const ogCoreDb = process.env.PI_CORE_DB_PATH;
  
  process.env.PI_DB_PATH = 'fallback.sqlite';
  process.env.PI_CORE_DB_PATH = 'core.sqlite';
  
  const runtime = createProductIntelligenceRuntime();
  assert.equal(runtime.dbPath, 'fallback.sqlite'); // PI_DB_PATH takes precedence
  
  delete process.env.PI_DB_PATH;
  const runtime2 = createProductIntelligenceRuntime();
  assert.equal(runtime2.dbPath, 'core.sqlite'); // PI_CORE_DB_PATH is fallback
  
  const runtime3 = createProductIntelligenceRuntime({ dbPath: 'explicit.sqlite' });
  assert.equal(runtime3.dbPath, 'explicit.sqlite'); // Explicit takes precedence

  if (ogDb === undefined) delete process.env.PI_DB_PATH; else process.env.PI_DB_PATH = ogDb;
  if (ogCoreDb === undefined) delete process.env.PI_CORE_DB_PATH; else process.env.PI_CORE_DB_PATH = ogCoreDb;
});

test('CLI human-rendering does not emit literal undefined for analytics', () => {
  let output = '';
  // A temporary database (never a file inside the checkout) and no provider
  // keys, so the child CLI can neither persist into the repo nor call a paid API.
  const tmpDir = mkdtempSync(join(tmpdir(), 'pi-transport-parity-'));
  const { APIFY_TOKEN, OPENAI_API_KEY, ...env } = process.env;
  try {
    // Run against a known fixture/cache or a dummy input.
    // We expect it to either succeed or fail gracefully.
    output = execSync('node bin/lagrange.js analyze B012345678 --capability CUSTOMER_SATISFACTION --scope AUTO --freshness REUSE', {
      env: { ...env, PI_DB_PATH: join(tmpDir, 'test.db') },
      cwd: new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
    }).toString();
  } catch (err) {
    output = (err.stdout ? err.stdout.toString() : '') + (err.stderr ? err.stderr.toString() : '');
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  assert.ok(!output.includes('undefined'), `Output should not contain literal "undefined". Got: ${output}`);
});
