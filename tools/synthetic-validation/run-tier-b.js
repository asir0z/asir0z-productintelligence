// TIER B runner — reuses the exact assertion engine from Tier A
// (run-tier-a.js#runScenario) over a larger parametric workload, then rolls
// the per-assertion results up into correctness metrics (mission section 14).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildRepresentative, SEED, TIER, MARKETPLACE_TAGS } from './scenarios/representative.js';
import { runScenario } from './run-tier-a.js';

const CATEGORY_RULES = [
  ['trend_classification', /trend$/],
  ['gated_direction', /assessed direction$/],
  ['trajectory_health', /trajectory: health$/],
  ['metric_tier', /tier$/],
  ['availability_state', /(AVAILABLE|UNAVAILABLE|is UNAVAILABLE)/],
  ['no_fabrication', /no-fabrication/],
  ['first_capture_nulls', /^t1 /],
  ['drivers', /^drivers:/],
  ['changeSince', /^changeSince:/],
  ['classified_change', /^classified:/],
  ['price_coherence', /price_list_price_coherence/],
  ['identity', /^identity:/],
];

function categorize(name) {
  for (const [cat, re] of CATEGORY_RULES) if (re.test(name)) return cat;
  return 'other';
}

export async function runTierB({ count = 120 } = {}) {
  const scratchDir = mkdtempSync(join(tmpdir(), 'lagrange-tierB-'));
  const started = Date.now();
  const products = buildRepresentative(count);
  const perScenario = [];
  const allResults = [];
  try {
    for (const scenario of products) {
      // eslint-disable-next-line no-await-in-loop
      const r = await runScenario(scenario, scratchDir);
      perScenario.push({ key: scenario.key, shape: scenario.shape, marketplaceTag: scenario.marketplaceTag, ...r.summary });
      for (const res of r.results) allResults.push({ ...res, shape: scenario.shape, marketplaceTag: scenario.marketplaceTag });
    }
  } finally {
    const anyFail = allResults.some((r) => !r.pass);
    if (!anyFail) rmSync(scratchDir, { recursive: true, force: true });
    else process.stdout.write(`(Tier B DBs kept: ${scratchDir})\n`);
  }

  // correctness metrics
  const byCategory = {};
  for (const r of allResults) {
    const cat = categorize(r.name);
    byCategory[cat] ??= { total: 0, pass: 0 };
    byCategory[cat].total += 1;
    if (r.pass) byCategory[cat].pass += 1;
  }
  const categoryAccuracy = Object.fromEntries(
    Object.entries(byCategory).map(([k, v]) => [k, { ...v, accuracy: +(v.pass / v.total).toFixed(4) }]),
  );

  const byShape = {};
  for (const s of perScenario) {
    byShape[s.shape] ??= { scenarios: 0, assertPass: 0, assertTotal: 0, cleanScenarios: 0 };
    byShape[s.shape].scenarios += 1;
    byShape[s.shape].assertPass += s.pass;
    byShape[s.shape].assertTotal += s.total;
    if (s.fail === 0) byShape[s.shape].cleanScenarios += 1;
  }

  const byMarketplace = {};
  for (const s of perScenario) {
    byMarketplace[s.marketplaceTag] ??= { scenarios: 0, cleanScenarios: 0, assertFail: 0 };
    byMarketplace[s.marketplaceTag].scenarios += 1;
    if (s.fail === 0) byMarketplace[s.marketplaceTag].cleanScenarios += 1;
    byMarketplace[s.marketplaceTag].assertFail += s.fail;
  }

  // false material-change: classified/changeSince said material where ground
  // truth expected none, and vice versa (only counts the paired assertions
  // that encode this, already in allResults as pass/fail)
  const materialFalsePos = allResults.filter((r) => !r.pass && /materialChangeCount|>=1 change when/.test(r.name) && r.expected === 0).length;
  const materialFalseNeg = allResults.filter((r) => !r.pass && /material change when a primary signal moved|>=1 change when values moved/.test(r.name)).length;

  const pass = allResults.filter((r) => r.pass).length;
  const summary = {
    tier: TIER,
    seed: SEED,
    productCount: products.length,
    timePoints: 5,
    captureRuns: products.reduce((s, p) => s + p.points.length, 0),
    marketplaceTags: MARKETPLACE_TAGS,
    assertions: allResults.length,
    pass,
    fail: allResults.length - pass,
    accuracyOverall: +(pass / allResults.length).toFixed(4),
    categoryAccuracy,
    byShape,
    byMarketplace,
    materialChange: { falsePositives: materialFalsePos, falseNegatives: materialFalseNeg },
    cleanScenarios: perScenario.filter((s) => s.fail === 0).length,
    durationMs: Date.now() - started,
    failing: allResults.filter((r) => !r.pass).map((r) => ({ context: r.context, shape: r.shape, name: r.name, expected: r.expected, actual: r.actual })),
  };
  return summary;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runTierB().then((s) => {
    process.stdout.write(`\nTIER B — ${s.productCount} products, ${s.captureRuns} capture runs, ${s.assertions} assertions\n`);
    process.stdout.write(`  overall accuracy: ${(s.accuracyOverall * 100).toFixed(2)}%  (${s.pass}/${s.assertions}), clean scenarios ${s.cleanScenarios}/${s.productCount}\n`);
    process.stdout.write('  by category:\n');
    for (const [k, v] of Object.entries(s.categoryAccuracy)) process.stdout.write(`    ${k.padEnd(22)} ${(v.accuracy * 100).toFixed(1)}%  (${v.pass}/${v.total})\n`);
    process.stdout.write('  by shape (clean scenarios / total):\n');
    for (const [k, v] of Object.entries(s.byShape)) process.stdout.write(`    ${k.padEnd(20)} ${v.cleanScenarios}/${v.scenarios}\n`);
    process.stdout.write(`  material-change false pos/neg: ${s.materialChange.falsePositives}/${s.materialChange.falseNegatives}\n`);
    if (s.failing.length) {
      process.stdout.write('  FAILING:\n');
      for (const f of s.failing.slice(0, 40)) process.stdout.write(`    [${f.shape}] ${f.context} :: ${f.name}\n      expected ${JSON.stringify(f.expected)} / actual ${JSON.stringify(f.actual)}\n`);
      if (s.failing.length > 40) process.stdout.write(`    ... +${s.failing.length - 40} more\n`);
    }
    process.stdout.write(`  duration ${s.durationMs}ms\n`);
    process.exitCode = s.fail === 0 ? 0 : 1;
  });
}
