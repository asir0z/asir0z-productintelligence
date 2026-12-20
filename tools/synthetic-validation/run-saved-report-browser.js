// Build apps/web first. Uses an already-installed operator Playwright module.
// Direct persistence seed; all acquisition routes and provider use fail closed.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { seedSavedReports } from '../../core/test/helpers/saved-report-fixture.js';
import { createServer } from '../../core/src/server.js';
import { openReadOnlyDb } from '../../core/src/persistence/db.js';
import net from 'node:net';

const root = fileURLToPath(new URL('../../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'pi-saved-browser-'));
const dbPath = join(scratch, 'test.db');
// The console is staff-only: seed a throwaway owner in a temp auth DB through
// the supported bootstrap CLI. The password lives only in this process.
const authDbPath = join(scratch, 'auth.db');
const ownerEmail = 'owner@saved-browser.test';
const ownerPassword = randomBytes(18).toString('base64url');
const seeded = seedSavedReports(dbPath);
let providerCalls = 0;
const fail = () => { providerCalls++; throw new Error('Saved browser reached provider/acquisition'); };
const options = { dbPath, intelligenceProvider: { name: 'fail-on-use', analyze: fail }, eventSink: fail };
for (const key of ['fixturePath', 'apifyToken', 'allowNewRun']) Object.defineProperty(options, key, { get: fail });
const server = createServer(options);
const coreRequests = [];
server.prependListener('request', (req, res) => {
  coreRequests.push(req.url);
  if (/\/(history|report|decision|compare)$/.test(req.url)) {
    res.writeHead(500); res.end('Acquisition forbidden in saved browser test');
    // Throw before the real handler can run, aborting this test process.
    throw new Error(`Forbidden Core route: ${req.url}`);
  }
});
function fingerprint() {
  const db = openReadOnlyDb(dbPath);
  try {
    return { hash: createHash('sha256').update(readFileSync(dbPath)).digest('hex'),
      counts: Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
        .map(({ name }) => [name, db.prepare(`SELECT count(*) n FROM "${name}"`).get().n])) };
  } finally { db.close(); }
}
let web, browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const coreUrl = `http://127.0.0.1:${server.address().port}`;
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const webPort = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const webUrl = `http://127.0.0.1:${webPort}`;
  const boot = spawnSync(process.execPath, [join(root, 'apps/web/scripts/bootstrap-owner.ts'), '--email', ownerEmail, '--db', authDbPath], {
    input: `${ownerPassword}\n`, encoding: 'utf8', env: { PATH: process.env.PATH },
  });
  if (boot.status !== 0) throw new Error(`owner bootstrap failed: ${boot.stderr}`);
  const before = fingerprint();
  web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(webPort)], {
    cwd: join(root, 'apps/web'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', APIFY_TOKEN: '', OPENAI_API_KEY: '', PI_CORE_API_URL: coreUrl,
      LAGRANGE_AUTH_DB_PATH: authDbPath,
      NODE_OPTIONS: `--import=${pathToFileURL(join(root, 'tools/synthetic-validation/lib/offline-guard.js')).href}` },
  });
  let serverLog = '';
  web.stdout.on('data', data => { serverLog += data; });
  web.stderr.on('data', data => { serverLog += data; });
  for (let i = 0; ; i++) {
    if (web.exitCode !== null || i > 120) throw new Error(`Test web did not start: ${serverLog}`);
    try { if ((await fetch(webUrl)).ok) break; } catch { /* starting */ }
    await sleep(250);
  }
  const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
  browser = await chromium.launch({
    headless: true,
    ...(process.env.LAGRANGE_BROWSER_EXECUTABLE
      ? { executablePath: process.env.LAGRANGE_BROWSER_EXECUTABLE }
      : {}),
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const networkErrors = [];
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(webUrl + '/') || url.startsWith('blob:')) return route.continue();
    networkErrors.push(url); return route.abort();
  });
  await context.addInitScript(() => localStorage.setItem('lagrange:locale', 'en'));
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.url().includes('/api/pi-core/')) requests.push(r.url()); });
  await page.goto(`${webUrl}/login`);
  await page.fill('input[name="email"]', ownerEmail);
  await page.fill('input[name="password"]', ownerPassword);
  await Promise.all([page.waitForURL(`${webUrl}/console`), page.click('button[type="submit"]')]);
  const savedResponse = page.waitForResponse(r => r.url().includes('/api/pi-core/saved-report?'));
  await page.getByRole('button').filter({ hasText: 'View saved' }).click();
  const bundle = await (await savedResponse).json();
  assert.equal(bundle.saved.listingId, seeded.listing.id);
  assert.equal(bundle.saved.reportId, seeded.reports[4].id);
  await page.getByText('Saved result · historical', { exact: true }).waitFor();
  await page.getByText('Unknown', { exact: true }).waitFor();
  await page.getByText('No saved decision is available.', { exact: false }).waitFor();
  const count = coreRequests.length;
  await page.getByRole('button', { name: /^tr$/i }).click();
  await page.getByText('Kayıtlı sonuç · geçmiş', { exact: true }).waitFor();
  await page.getByText('Bilinmiyor', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Yazdır / PDF kaydet', exact: true }).waitFor();
  await page.getByRole('button', { name: /^en$/i }).click();
  await page.getByText('Saved result · historical', { exact: true }).waitFor();
  assert.equal(coreRequests.length, count, 'locale switch must operate on loaded bundle');
  const disclosure = page.locator('summary').filter({ hasText: 'Why? View' }).first();
  await disclosure.click();
  await disclosure.locator('..').getByRole('button').first().click();
  await disclosure.locator('..').getByText('29.90', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  assert.match(await page.getByRole('dialog').innerText(), /SAVED HISTORICAL RESULT/);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export TXT', exact: true }).click();
  assert.match((await download).suggestedFilename(), /\.txt$/);
  const htmlResponse = page.waitForResponse(r => r.url().endsWith('/api/pi-core/export') && r.request().postDataJSON()?.format === 'html');
  const printTab = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Print / save PDF', exact: true }).click();
  assert.match(await (await htmlResponse).text(), /Saved historical result/);
  const preview = await printTab;
  await preview.waitForURL(/^blob:/);
  assert.match(await preview.locator('body').innerText(), /SAVED HISTORICAL RESULT|Saved historical result/i);
  await preview.close();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.waitForLoadState('networkidle');
  assert.ok(!requests.some(url => /\/(history|report|decision|compare)$/.test(url)));
  assert.equal(requests.filter(url => url.includes('/saved-report?')).length, 1);
  assert.equal(providerCalls, 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(networkErrors, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(fingerprint(), before);
  assert.doesNotMatch(serverLog, /OFFLINE_GUARD/);
  console.log(JSON.stringify({ result: 'PASS', savedReads: 1, locale: 'EN → TR → EN', evidence: 'PASS',
    export: 'TXT / HTML / share fallback', acquisitionRequests: 0, providerCalls, database: 'hash + all table counts unchanged', browserErrors: errors.length }));
} finally {
  await browser?.close();
  if (web && web.exitCode === null) await new Promise(resolve => { web.once('exit', resolve); web.kill(); });
  await new Promise(resolve => server.close(resolve));
  rmSync(scratch, { recursive: true, force: true });
}

