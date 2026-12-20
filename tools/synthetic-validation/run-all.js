// Orchestrator — runs the full synthetic validation and emits the
// machine-readable result JSON. The human-readable report is written by hand
// from this JSON (see ~/LAGRANGE-SYNTHETIC-VALIDATION-2026-09-05.md).

import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { runTierA } from './run-tier-a.js';
import { runCapabilities } from './run-capabilities.js';
import { runTierB } from './run-tier-b.js';
import { runTierC } from './run-tier-c.js';
import { runInvariants } from './run-invariants.js';
import { runExport } from './run-export.js';
import { runUiSmoke } from './run-ui-smoke.js';

function gitSha() {
  try {
    return execSync('git rev-parse HEAD', { cwd: process.cwd() }).toString().trim();
  } catch {
    return null;
  }
}
function pkgVersions() {
  try {
    return {
      node: process.version,
      sqlite: 'node:sqlite (built-in)',
    };
  } catch {
    return { node: process.version };
  }
}

const ACCEPTANCE = [
  ['tierA_all_pass', (r) => r.tierA.fail === 0],
  ['tierB_all_pass', (r) => r.tierB.fail === 0],
  ['no_cross_product_contamination', (r) => !r.invariants.failing.some((f) => /isolation/.test(f.name))],
  ['no_fabricated_evidence', (r) => !r.tierA.failing.some((f) => /no-fabrication/.test(f.name)) && !r.tierB.failing.some((f) => /no-fabrication/.test(f.name))],
  ['missing_data_never_zero', (r) => !r.tierA.failing.some((f) => /UNAVAILABLE/.test(f.name))],
  ['history_ordering_correct', (r) => !r.invariants.failing.some((f) => /chronology/.test(f.name))],
  ['first_capture_behavior_correct', (r) => !r.invariants.failing.some((f) => /first-capture/.test(f.name)) && !r.tierA.failing.some((f) => /^t1 /.test(f.name))],
  ['controlled_trends_classified_correctly', (r) => r.tierB.categoryAccuracy.trend_classification?.accuracy === 1 && r.tierB.categoryAccuracy.trajectory_health?.accuracy === 1],
  ['expected_material_changes_detected', (r) => r.tierB.materialChange.falseNegatives === 0],
  ['no_false_material_changes', (r) => r.tierB.materialChange.falsePositives === 0],
  ['deterministic_rerun', (r) => !r.invariants.failing.some((f) => /determinism/.test(f.name)) && r.tierC.determinismAtScaleOk],
  ['export_content_consistent_with_core', (r) => r.export.fail === 0],
  ['invariants_all_pass', (r) => r.invariants.fail === 0],
  ['export_all_pass', (r) => r.export.fail === 0],
  ['ui_smoke_pass_or_skipped', (r) => r.uiSmoke.skipped === true || r.uiSmoke.fail === 0],
  // 2026-09-15 level-up sprint: Voice of Customer / Competitor / Decision
  // Intelligence / provider-degradation golden scenarios (run-capabilities.js).
  ['capabilities_all_pass', (r) => r.capabilities.fail === 0],
];

export async function runAll({ stressN = Number(process.env.LAGRANGE_STRESS_N || 400) } = {}) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();

  process.stderr.write('running Tier A (golden micro)...\n');
  const tierA = await runTierA();
  process.stderr.write('running Tier A-capabilities (VoC / Competitor / Decision / provider degradation)...\n');
  const capabilities = await runCapabilities();
  process.stderr.write('running Tier B (representative)...\n');
  const tierB = await runTierB({ count: 120 });
  process.stderr.write('running invariant suite...\n');
  const invariants = await runInvariants();
  process.stderr.write('running export validation...\n');
  const exportRes = await runExport({ keepSamples: true });
  process.stderr.write(`running Tier C (stress, N=${stressN})...\n`);
  const tierC = await runTierC({ products: stressN });

  let uiSmoke = { skipped: true, reason: 'set LAGRANGE_UI_SMOKE=1 to run (starts core + next dev)' };
  if (process.env.LAGRANGE_UI_SMOKE === '1') {
    process.stderr.write('running UI smoke (core + next dev)...\n');
    try {
      const u = await runUiSmoke();
      uiSmoke = { total: u.total, pass: u.pass, fail: u.fail, failing: u.failing.map((f) => ({ name: f.name })), results: u.results.map((r) => ({ name: r.name, pass: r.pass })) };
    } catch (e) {
      uiSmoke = { error: e.message };
    }
  }

  const result = {
    tierA,
    capabilities,
    tierB,
    tierC,
    invariants: { total: invariants.total, pass: invariants.pass, fail: invariants.fail, durationMs: invariants.durationMs, failing: invariants.failing.map((f) => ({ name: f.name, expected: f.expected, actual: f.actual })), results: invariants.results.map((r) => ({ name: r.name, pass: r.pass })) },
    export: { total: exportRes.total, pass: exportRes.pass, fail: exportRes.fail, failing: exportRes.failing.map((f) => ({ name: f.name })), results: exportRes.results.map((r) => ({ name: r.name, pass: r.pass })) },
    uiSmoke,
  };

  const acceptance = Object.fromEntries(ACCEPTANCE.map(([k, fn]) => [k, safeBool(fn, result)]));
  const acceptancePassed = Object.values(acceptance).every(Boolean);

  const uiT = uiSmoke.skipped || uiSmoke.error ? 0 : uiSmoke.total;
  const uiP = uiSmoke.skipped || uiSmoke.error ? 0 : uiSmoke.pass;
  const totalAssertions =
    tierA.assertions + capabilities.assertions + tierB.assertions + invariants.total + exportRes.total + tierC.correctnessSample.assertions + uiT;
  const totalPass =
    tierA.pass + capabilities.pass + tierB.pass + invariants.pass + exportRes.pass + tierC.correctnessSample.pass + uiP;

  const verdict = acceptancePassed
    ? totalPass === totalAssertions
      ? 'PASS'
      : 'PASS WITH LIMITATIONS'
    : 'FAIL';

  const doc = {
    meta: {
      title: 'LAGRANGE — Canonical Synthetic Validation & Stress Test',
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      gitSha: gitSha(),
      branch: safeExec('git rev-parse --abbrev-ref HEAD'),
      runtime: pkgVersions(),
      seed: 20260905,
      newBillableApifyRuns: 0,
      newPaidResources: 0,
    },
    totals: { assertions: totalAssertions, pass: totalPass, fail: totalAssertions - totalPass },
    acceptance,
    acceptancePassed,
    verdict,
    ...result,
  };

  return doc;
}

function safeBool(fn, r) {
  try {
    return Boolean(fn(r));
  } catch {
    return false;
  }
}
function safeExec(cmd) {
  try {
    return execSync(cmd).toString().trim();
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runAll().then((doc) => {
    const out = join(homedir(), 'LAGRANGE-SYNTHETIC-VALIDATION-2026-09-05.json');
    writeFileSync(out, JSON.stringify(doc, null, 2));
    process.stdout.write(`\n=== VERDICT: LAGRANGE VALIDATION: ${doc.verdict} ===\n`);
    process.stdout.write(`total assertions ${doc.totals.pass}/${doc.totals.assertions} (${doc.totals.fail} failing)\n`);
    process.stdout.write('acceptance gate:\n');
    for (const [k, v] of Object.entries(doc.acceptance)) process.stdout.write(`  ${v ? 'PASS' : 'FAIL'}  ${k}\n`);
    process.stdout.write(`\nwrote ${out}\n`);
    process.exitCode = doc.verdict === 'FAIL' ? 1 : 0;
  });
}
