import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// No YAML dependency in this repo (core/ is intentionally zero-npm-deps) —
// docker-compose.yml's structure is simple/stable enough that scoping a
// line-based check to the pi-core service block is more honest than adding
// a parser dependency just for this. Proves the Docker networking security
// boundary documented in docker-compose.yml and core/src/server.js: n8n
// reaches pi-core only over the private compose network, never via a
// published host port.
const HERE = dirname(fileURLToPath(import.meta.url));
const COMPOSE_PATH = join(HERE, '..', '..', 'docker-compose.yml');

function piCoreServiceBlock() {
  const lines = readFileSync(COMPOSE_PATH, 'utf8').split('\n');
  const start = lines.findIndex((line) => /^\s{2}pi-core:\s*$/.test(line));
  assert.ok(start !== -1, 'docker-compose.yml has no top-level "pi-core:" service');

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s{2}\S/.test(lines[i])) { // next 2-space-indented service/top-level key
      end = i;
      break;
    }
  }
  return lines.slice(start, end);
}

test('pi-core service explicitly sets PI_CORE_HOST=0.0.0.0 for the container-network bind', () => {
  const block = piCoreServiceBlock();
  assert.ok(
    block.some((line) => /^\s*-\s*PI_CORE_HOST=0\.0\.0\.0\s*$/.test(line)),
    'pi-core service must explicitly opt into the 0.0.0.0 bind via environment — it must never inherit that from a code-level default',
  );
});

test('pi-core service publishes no host port — reachable only over the private compose network', () => {
  const block = piCoreServiceBlock();
  assert.ok(
    !block.some((line) => /^\s{4}ports:\s*$/.test(line)),
    'pi-core must not have a "ports:" mapping — publishing 8890 to the host would defeat the network-isolation boundary',
  );
  assert.ok(
    !block.some((line) => /8890:/.test(line)),
    'no line in the pi-core service block should attempt to publish port 8890 to the host',
  );
});

test('pi-core service stays on the shared n8n_net network so n8n can reach http://pi-core:8890', () => {
  const block = piCoreServiceBlock();
  const networksIdx = block.findIndex((line) => /^\s{4}networks:\s*$/.test(line));
  assert.ok(networksIdx !== -1, 'pi-core must declare a networks: section');
  assert.ok(block.slice(networksIdx, networksIdx + 3).some((line) => /n8n_net/.test(line)));
});

test('core/src/server.js documents and defaults to 127.0.0.1 for direct host/dev/CLI execution', () => {
  const serverSrc = readFileSync(join(HERE, '..', 'src', 'server.js'), 'utf8');
  assert.match(serverSrc, /DEFAULT_HOST\s*=\s*['"]127\.0\.0\.1['"]/);
  assert.match(serverSrc, /process\.env\.PI_CORE_HOST\s*\?\?\s*DEFAULT_HOST/);
});
