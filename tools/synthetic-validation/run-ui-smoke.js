// BOUNDED UI SMOKE TEST (mission section 20). Starts Core on loopback with a
// disposable DB, starts `next dev` for apps/web pointed at it, then exercises
// the real Lagrange presentation-integration path over HTTP:
//   - the page is served and ships the client (hydration) bundle
//   - the /api/pi-core/* proxy routes reach Core
//   - a fixture capture round-trips into a rendered report + history + change
//   - the in-app export path returns a downloadable artifact
//
// No headless browser is available in this environment (installing one is out
// of scope for a zero-new-resources validation), so "controls respond" is
// checked at the proxy/API boundary the controls call, and the served HTML is
// asserted to contain the interactive control markup + the Next client
// runtime. A DOM-level click test is left for a session with Playwright.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { makeCollector } from './lib/checks.js';

const REPO = resolve(join(new URL('.', import.meta.url).pathname, '..', '..'));
const CORE_PORT = 8899;
const WEB_PORT = 3199;
const CORE = `http://127.0.0.1:${CORE_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

async function waitFor(url, { tries = 60, everyMs = 1000, expect = (r) => r.ok } = {}) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url);
      if (expect(r)) return r;
    } catch {
      /* not up yet */
    }
    await sleep(everyMs);
  }
  throw new Error(`timed out waiting for ${url}`);
}

export async function runUiSmoke() {
  const c = makeCollector('ui-smoke');
  const scratch = mkdtempSync(join(tmpdir(), 'lagrange-ui-'));
  const dbPath = join(scratch, 'ui.db');
  const procs = [];
  const kill = () => procs.forEach((p) => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } });

  try {
    const core = spawn(process.execPath, ['core/src/server.js'], {
      cwd: REPO,
      env: { ...process.env, PI_CORE_HOST: '127.0.0.1', PI_CORE_PORT: String(CORE_PORT), PI_CORE_DB_PATH: dbPath, PI_CORE_ALLOW_NEW_APIFY_RUN: 'false' },
      detached: true,
      stdio: 'ignore',
    });
    procs.push(core);
    await waitFor(`${CORE}/ready`, { expect: (r) => r.status === 200 });
    c.ok('Core /ready returns 200 with disposable DB', true);

    const web = spawn('npx', ['next', 'dev', '-p', String(WEB_PORT), '-H', '127.0.0.1'], {
      cwd: join(REPO, 'apps/web'),
      env: { ...process.env, NEXT_PUBLIC_PI_CORE_API_URL: CORE, NODE_ENV: 'development' },
      detached: true,
      stdio: 'ignore',
    });
    procs.push(web);
    await waitFor(`${WEB}/`, { tries: 90, expect: (r) => r.status === 200 });
    c.ok('Next dev server serves / with 200', true);

    // --- page + hydration ---------------------------------------------------
    const html = await (await fetch(`${WEB}/`)).text();
    c.check('page: mentions Lagrange', /Lagrange/i.test(html), 'Lagrange', /Lagrange/i.test(html));
    c.check('page: ships the Next client runtime (hydration)', /\/_next\/static\/chunks\//.test(html), '_next/static/chunks', /\/_next\/static\/chunks\//.test(html));
    c.check('page: renders the mode toggle control (Real product / Demo)', /Real product|Gerçek ürün/.test(html) && /Demo|örnek/i.test(html), 'mode toggle', 'checked');
    c.check('page: renders a locale switch (EN / TR)', />EN<|>TR<|>en<|>tr</i.test(html), 'locale switch', 'checked');

    // --- proxy: status ---------------------------------------------------
    const status = await (await fetch(`${WEB}/api/pi-core/status`)).json();
    c.check('proxy /api/pi-core/status: Core reachable + ready', status.reachable === true && status.ready?.ready === true, 'reachable+ready', JSON.stringify({ reachable: status.reachable, ready: status.ready?.ready }));

    // --- proxy: fixtures list ------------------------------------------------
    const fx = await (await fetch(`${WEB}/api/pi-core/fixtures`)).json();
    c.check('proxy /api/pi-core/fixtures: returns >= 3 canned captures', (fx.fixtures?.length ?? 0) >= 3, '>=3', fx.fixtures?.length ?? 0);

    // --- proxy: history round-trip (fixture capture, first + second) -------
    const h1 = await (await fetch(`${WEB}/api/pi-core/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: 'B0FIXTURE1', fixtureKey: 'capture_1' }) })).json();
    c.check('history #1: 200 with a reportModel + null baseline', !!h1.reportModel && (h1.history?.baseline ?? null) === null, 'reportModel + baseline null', JSON.stringify({ hasReport: !!h1.reportModel, baseline: h1.history?.baseline ?? null }));
    c.check('history #1: metricHistory / ratingTrajectory null on first capture', h1.metricHistory == null && h1.ratingTrajectory == null, 'both null', JSON.stringify({ mh: h1.metricHistory, rt: h1.ratingTrajectory }));

    const h2 = await (await fetch(`${WEB}/api/pi-core/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: 'B0FIXTURE1', fixtureKey: 'capture_2' }) })).json();
    c.check('history #2: baseline now present (classified change intelligence live)', h2.history?.baseline != null, 'baseline != null', h2.history?.baseline != null);
    c.check('history #2: changeSince present on the reportModel', h2.reportModel?.changeSince != null, 'changeSince != null', h2.reportModel?.changeSince != null);
    c.check('history #2: metricHistory now present (>=2 analyses)', h2.metricHistory != null && h2.metricHistory.analysisCount >= 2, 'metricHistory analysisCount>=2', h2.metricHistory?.analysisCount);
    const unavailable = (h2.reportModel?.metrics ?? []).filter((m) => m.state !== 'AVAILABLE');
    c.check('history #2: any UNAVAILABLE metric still states a reason (honest empty state)', unavailable.every((m) => typeof m.reason === 'string' && m.reason), 'all have reasons', `${unavailable.length} unavailable`);

    // --- proxy: export -------------------------------------------------------
    const exp = await fetch(`${WEB}/api/pi-core/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format: 'txt', locale: 'en', report: h2 }) });
    const expText = await exp.text();
    c.check('export: 200 text/plain attachment', exp.status === 200 && /text\/plain/.test(exp.headers.get('content-type') ?? ''), '200 text/plain', `${exp.status} ${exp.headers.get('content-type')}`);
    c.check('export: Content-Disposition is an attachment filename', /attachment; filename=/.test(exp.headers.get('content-disposition') ?? ''), 'attachment; filename=', exp.headers.get('content-disposition'));
    c.check('export: body carries the ASIN and is non-trivial', expText.includes('B0FIXTURE1') && expText.length > 400, 'ASIN + >400 bytes', `${expText.length} bytes`);
    c.check('export: body leaks no token / path / fixture ref', !/apify|token|\/var\/folders\/|fixture:\//i.test(expText), 'clean', 'checked');

    // --- error path: malformed body -> clean 4xx, not a 500 crash ---------
    const bad = await fetch(`${WEB}/api/pi-core/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
    c.check('error path: malformed history request => 4xx JSON, not 500', bad.status >= 400 && bad.status < 500, '4xx', bad.status);
  } finally {
    kill();
    await sleep(500);
    rmSync(scratch, { recursive: true, force: true });
  }

  const s = c.summary();
  return { ...s, results: c.results, failing: c.results.filter((r) => !r.pass) };
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runUiSmoke().then((s) => {
    for (const r of s.results) process.stdout.write(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}${r.pass ? '' : `\n       expected ${JSON.stringify(r.expected)} / actual ${JSON.stringify(r.actual)}`}\n`);
    process.stdout.write(`\nUI SMOKE: ${s.pass}/${s.total} — ${s.fail} failing\n`);
    process.exitCode = s.fail === 0 ? 0 : 1;
  }).catch((e) => {
    process.stdout.write(`UI SMOKE ERROR: ${e.message}\n`);
    process.exitCode = 1;
  });
}
