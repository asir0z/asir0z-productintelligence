import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

// Exercises the actual `node server.js` script entrypoint (the
// `if (import.meta.url === ...)` branch, only reachable by running this
// file directly — createServer()/server.test.js never touches it) so the
// PI_CORE_HOST default/override behavior the Docker networking contract
// depends on is proven for real, not just asserted against whatever host
// string the in-process test harness happens to pass to server.listen().
const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER_SCRIPT = join(HERE, '..', 'src', 'server.js');

function runServerScript(extraEnv) {
  return new Promise((resolve, reject) => {
    const { PI_CORE_HOST, PI_CORE_PORT, PI_CORE_DB_PATH, ...baseEnv } = process.env;
    const dbPath = join(mkdtempSync(join(tmpdir(), 'pi-core-entrypoint-')), 'test.db');
    const child = spawn(process.execPath, [SERVER_SCRIPT], {
      env: { ...baseEnv, PI_CORE_PORT: '0', PI_CORE_DB_PATH: dbPath, ...extraEnv }, // port 0 — OS-assigned, loopback-safe, no real network dependency
    });

    const rl = createInterface({ input: child.stderr });
    const timeout = setTimeout(() => {
      rl.close();
      child.kill();
      reject(new Error('server script never logged a pi-core.server.listening event within 5s'));
    }, 5000);

    rl.on('line', (line) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        return; // ignore any non-JSON stderr noise
      }
      if (parsed.event === 'pi-core.server.listening') {
        clearTimeout(timeout);
        rl.close();
        child.kill();
        resolve(parsed);
      }
    });

    child.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

test('script entrypoint binds 127.0.0.1 by default when PI_CORE_HOST is unset', async () => {
  const { host } = await runServerScript({});
  assert.equal(host, '127.0.0.1');
});

test('script entrypoint honors PI_CORE_HOST=0.0.0.0 — the override docker-compose.yml relies on for the container-network bind', async () => {
  const { host } = await runServerScript({ PI_CORE_HOST: '0.0.0.0' });
  assert.equal(host, '0.0.0.0');
});

test('script entrypoint refuses to start on an invalid PI_CORE_CAPTURE_TTL_HOURS', async () => {
  const { PI_CORE_HOST, PI_CORE_PORT, PI_CORE_DB_PATH, ...baseEnv } = process.env;
  const dbPath = join(mkdtempSync(join(tmpdir(), 'pi-core-entrypoint-')), 'test.db');
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    env: { ...baseEnv, PI_CORE_PORT: '0', PI_CORE_DB_PATH: dbPath, PI_CORE_CAPTURE_TTL_HOURS: 'one day' },
  });
  const events = [];
  createInterface({ input: child.stderr }).on('line', (line) => {
    try {
      events.push(JSON.parse(line));
    } catch {
      // ignore non-JSON stderr noise
    }
  });
  const timeout = setTimeout(() => child.kill(), 5000);
  const code = await new Promise((resolve) => child.on('close', resolve));
  clearTimeout(timeout);
  assert.equal(code, 1);
  assert.ok(events.some((e) => e.event === 'pi-core.server.invalid_config' && /PI_CORE_CAPTURE_TTL_HOURS/.test(e.error)));
  assert.ok(!events.some((e) => e.event === 'pi-core.server.listening'));
});
