// Build apps/web first. Playwright is an optional operator-side test tool:
// install it outside this repo or set LAGRANGE_PLAYWRIGHT_MODULE to its ESM
// entrypoint. No production URL, credentials, database, or acquisition used.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'lagrange-browser-'));
const coreUrl = 'http://127.0.0.1:8898';
const webUrl = 'http://127.0.0.1:3299';
const processes = [];
const env = { ...process.env, APIFY_TOKEN: '', OPENAI_API_KEY: '',
  PI_INTELLIGENCE_PROVIDER: 'null',
  PI_CORE_ALLOW_NEW_APIFY_RUN: 'false', PI_CORE_HOST: '127.0.0.1',
  PI_CORE_PORT: '8898', PI_CORE_DB_PATH: join(scratch, 'test.db'),
  PI_CORE_API_URL: coreUrl, LAGRANGE_AUTH_DB_PATH: join(scratch, 'auth.db') };
// Throwaway console owner (temp auth DB; password held only in this process).
const ownerEmail = 'owner@workflow-browser.test';
const ownerPassword = randomBytes(18).toString('base64url');

async function ready(url, child) {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`Test service exited: ${child.exitCode}`);
    try { if ((await fetch(url)).ok) return; } catch { /* starting */ }
    await sleep(250);
  }
  throw new Error(`Test service did not become ready: ${url}`);
}

try {
  // Refuse occupied ports; otherwise a test could unknowingly write to an
  // unrelated local Core rather than the disposable database above.
  for (const url of [coreUrl, webUrl]) {
    let occupied = false;
    try { await fetch(url); occupied = true; } catch { /* free */ }
    if (occupied) throw new Error(`Test port is already occupied: ${url}`);
  }
  const core = spawn(process.execPath, ['core/src/server.js'], { cwd: repo, env, stdio: 'ignore' });
  processes.push(core);
  await ready(`${coreUrl}/ready`, core);
  const web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3299'],
    { cwd: join(repo, 'apps/web'), env, stdio: 'ignore' });
  processes.push(web);
  await ready(webUrl, web);
  const boot = spawnSync(process.execPath, ['apps/web/scripts/bootstrap-owner.ts', '--email', ownerEmail, '--db', env.LAGRANGE_AUTH_DB_PATH],
    { cwd: repo, input: `${ownerPassword}\n`, encoding: 'utf8', env: { PATH: process.env.PATH } });
  if (boot.status !== 0) throw new Error(`owner bootstrap failed: ${boot.stderr}`);
  const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
  const loginBrowser = await chromium.launch({ headless: true });
  try {
    const context = await loginBrowser.newContext();
    const page = await context.newPage();
    await page.goto(`${webUrl}/login`);
    await page.fill('input[name="email"]', ownerEmail);
    await page.fill('input[name="password"]', ownerPassword);
    await Promise.all([page.waitForURL(`${webUrl}/console`), page.click('button[type="submit"]')]);
    process.env.LAGRANGE_BROWSER_STORAGE = join(scratch, 'session.json');
    await context.storageState({ path: process.env.LAGRANGE_BROWSER_STORAGE });
  } finally {
    await loginBrowser.close();
  }
  process.env.LAGRANGE_BROWSER_WEB_URL = `${webUrl}/console`;
  process.env.LAGRANGE_BROWSER_CORE_URL = coreUrl;
  process.env.LAGRANGE_BROWSER_ARTIFACTS = scratch;
  for (const test of ['evidence', 'selection', 'competitors', 'locale-switch', 'comparison-evidence', 'intelligence']) {
    await import(`./browser/${test}.js`);
  }
  console.log('WORKFLOW BROWSER: PASS — EN/TR evidence, selection consistency, competitor errors');
} finally {
  await Promise.all(processes.map(child => new Promise(resolve => {
    if (child.exitCode !== null) return resolve();
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    timeout.unref();
    child.once('exit', () => { clearTimeout(timeout); resolve(); });
    child.kill('SIGTERM');
  })));
  rmSync(scratch, { recursive: true, force: true });
}
