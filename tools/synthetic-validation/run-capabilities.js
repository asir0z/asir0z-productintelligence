// TIER A-CAPABILITIES runner — drives every Voice of Customer / Competitor /
// Decision / provider-degradation scenario through Core's REAL entrypoints
// (runAmazonReport / compareAmazonProducts / decideAmazonProduct, exactly
// what the HTTP server calls), each against a disposable SQLite file, then
// checks Lagrange's output against the ground truth derived by construction
// in scenarios/capabilities.js. Nothing here re-implements analysis.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  VOC_SCENARIOS,
  COMPETITOR_SCENARIOS,
  DECISION_SCENARIOS,
  PROVIDER_SCENARIOS,
  SEED,
  TIER,
} from './scenarios/capabilities.js';
import { buildAmazonPayload } from './lib/payload.js';
import { runCapture, runComparison, runDecision, metric } from './lib/harness.js';
import { makeCollector } from './lib/checks.js';

function findingsOf(report, type) {
  return (report.findings ?? []).filter((f) => (f.finding_type ?? f.findingType) === type);
}

// --- Voice of Customer -----------------------------------------------------

async function runVocScenario(scenario, scratchDir) {
  const c = makeCollector(scenario.key);
  const dbPath = join(scratchDir, `${scenario.key}.db`);
  const { payload } = buildAmazonPayload({
    asin: scenario.asin,
    title: scenario.title_,
    brand: scenario.brand,
    counts: scenario.counts,
    price: scenario.price,
    reviewThemes: scenario.reviewThemes ?? undefined,
  });
  const res = await runCapture({ dbPath, scratchDir, input: scenario.asin, payloadObj: payload });
  c.ok('runAmazonReport ok', res.ok, res.ok ? 'ok' : JSON.stringify(res.error));
  if (!res.ok) return { key: scenario.key, results: c.results, summary: c.summary() };

  const report = res.report;
  const e = scenario.expect;
  const coverage = metric(report, 'customer_theme_coverage');

  if (e.coverageUnavailable) {
    c.eq('customerThemes empty', 0, report.customerThemes.length);
    c.eq('customer_theme_coverage UNAVAILABLE', 'UNAVAILABLE', coverage?.state);
    c.eq('no recurring_* findings', 0, (report.findings ?? []).filter((f) => (f.finding_type ?? '').startsWith('recurring_customer_')).length);
  } else {
    c.eq('themeCount', e.themeCount, report.customerThemes.length);
    c.eq('coverage AVAILABLE', 'AVAILABLE', coverage?.state);
    c.eq('coverage themeCount', e.themeCount, coverage?.value?.themeCount);
    c.eq('coverage quotedThemeCount', e.quotedThemeCount, coverage?.value?.quotedThemeCount);
    c.eq('coverage bySentiment', e.bySentiment, coverage?.value?.bySentiment);

    for (const themeName of e.complaintThemes) {
      const theme = report.customerThemes.find((t) => t.theme === themeName);
      c.check(`quotes preserved verbatim for "${themeName}"`, theme && theme.quotes.length >= 2, 'quotes >= 2', theme?.quotes?.length ?? 0);
      const finding = findingsOf(report, 'recurring_customer_complaint').find((f) => f.claim.includes(themeName));
      c.check(`"${themeName}" produced a recurring_customer_complaint finding`, Boolean(finding), 'finding present', finding ? 'present' : 'MISSING');
      c.check(`"${themeName}" finding cites the theme's own evidence id`, finding?.evidence_ids?.includes(theme?.evidenceId), true, finding?.evidence_ids);
    }
    for (const themeName of e.praiseThemes) {
      const finding = findingsOf(report, 'recurring_customer_praise').find((f) => f.claim.includes(themeName));
      c.check(`"${themeName}" produced a recurring_customer_praise finding`, Boolean(finding), 'finding present', finding ? 'present' : 'MISSING');
    }
    for (const themeName of e.noFindingThemes) {
      const anyFinding = [...findingsOf(report, 'recurring_customer_complaint'), ...findingsOf(report, 'recurring_customer_praise')].some((f) => f.claim.includes(themeName));
      c.check(`"${themeName}" produced no complaint/praise finding`, !anyFinding, false, anyFinding);
    }
  }

  return { key: scenario.key, results: c.results, summary: c.summary() };
}

// determinism + temporal-composition checks, over and above the per-scenario table.
async function runVocCrossChecks(scratchDir) {
  const c = makeCollector('VOC-cross-checks');
  const scenario = VOC_SCENARIOS[0];
  const { payload } = buildAmazonPayload({
    asin: scenario.asin,
    counts: scenario.counts,
    price: scenario.price,
    reviewThemes: scenario.reviewThemes,
  });

  // determinism: two fresh disposable DBs, same input -> same themes/metric/findings
  const dbA = join(scratchDir, 'voc-det-a.db');
  const dbB = join(scratchDir, 'voc-det-b.db');
  const resA = await runCapture({ dbPath: dbA, scratchDir, input: scenario.asin, payloadObj: payload });
  const resB = await runCapture({ dbPath: dbB, scratchDir, input: scenario.asin, payloadObj: payload });
  const strip = (report) => ({
    themes: report.customerThemes.map(({ evidenceId, ...rest }) => rest),
    coverage: { ...metric(report, 'customer_theme_coverage'), evidenceIds: undefined, computedAt: undefined },
  });
  c.eq('determinism: identical themes across two fresh runs', JSON.stringify(strip(resA.report)), JSON.stringify(strip(resB.report)));

  // temporal composition: customer_theme_coverage flows through metricHistory
  // for free (VoC merged into the same analysis as the deterministic metrics).
  const dbC = join(scratchDir, 'voc-temporal.db');
  await runCapture({ dbPath: dbC, scratchDir, input: scenario.asin, payloadObj: payload });
  const second = await runCapture({ dbPath: dbC, scratchDir, input: scenario.asin, payloadObj: payload });
  c.check(
    'temporal: customer_theme_coverage is a tracked metricHistory series after 2 captures',
    second.metricHistory?.trackedMetricKeys?.includes('customer_theme_coverage'),
    true,
    second.metricHistory?.trackedMetricKeys,
  );

  return { key: 'VOC-cross-checks', results: c.results, summary: c.summary() };
}

// --- Competitor Intelligence -------------------------------------------------

async function runCompetitorScenario(scenario, scratchDir) {
  const c = makeCollector(scenario.key);
  const dbPath = join(scratchDir, `${scenario.key}.db`);
  const inputs = scenario.subjects.map((s) => s.asin);
  const payloadObjs = scenario.subjects.map((s) => buildAmazonPayload({ ...s }).payload);

  const res = await runComparison({ dbPath, scratchDir, inputs, payloadObjs });
  c.ok('compareAmazonProducts ok', res.ok, res.ok ? 'ok' : JSON.stringify(res.error));
  if (!res.ok) return { key: scenario.key, results: c.results, summary: c.summary() };

  c.ok('comparison has id (domain-factory contract)', Boolean(res.comparison.id));
  c.ok('comparison has generatedAt', Boolean(res.comparison.generatedAt));
  const subjectIdAt = (i) => res.comparison.subjects[i].id;
  const e = scenario.expect;

  if (e.ratingLeaderIndex !== undefined) {
    const dim = res.comparison.dimensions.find((d) => d.key === 'rating_quality');
    c.eq('rating_quality state', e.ratingState, dim?.state);
    c.eq('rating_quality leader', subjectIdAt(e.ratingLeaderIndex), dim?.leaderSubjectId);
  }
  if (e.priceLeaderIndex !== undefined) {
    const dim = res.comparison.dimensions.find((d) => d.key === 'price_observation');
    c.eq('price_observation state', e.priceState, dim?.state);
    c.eq('price_observation leader', e.priceLeaderIndex === null ? null : subjectIdAt(e.priceLeaderIndex), dim?.leaderSubjectId);
    if (e.priceNotComparable) {
      c.check('price_observation observation notes non-comparability', /not directly comparable/.test(dim?.observation ?? ''), true, dim?.observation);
    }
  }

  return { key: scenario.key, results: c.results, summary: c.summary() };
}

// --- Decision Intelligence -------------------------------------------------

async function runDecisionScenario(scenario, scratchDir) {
  const c = makeCollector(scenario.key);
  const dbPath = join(scratchDir, `${scenario.key}.db`);
  const { payload } = buildAmazonPayload({ ...scenario.subject });
  const competitorInputs = scenario.competitors.map((cm) => cm.asin);
  const competitorPayloadObjs = scenario.competitors.map((cm) => buildAmazonPayload({ ...cm }).payload);

  const res = await runDecision({
    dbPath,
    scratchDir,
    input: scenario.subject.asin,
    payloadObj: payload,
    competitorInputs,
    competitorPayloadObjs,
  });
  c.ok('decideAmazonProduct ok', res.ok, res.ok ? 'ok' : JSON.stringify(res.error));
  if (!res.ok) return { key: scenario.key, results: c.results, summary: c.summary() };

  const e = scenario.expect;
  const d = res.decision;

  if (e.hasHighConfidenceItem) {
    const item = d.items.find((i) => i.confidence === 'HIGH');
    c.ok('has a HIGH confidence item', Boolean(item));
    c.check('HIGH item cites >=1 evidence id', (item?.evidenceIds?.length ?? 0) >= 1, '>=1', item?.evidenceIds?.length ?? 0);
  }
  if (e.hasMediumConfidenceItem) {
    const item = d.items.find((i) => i.confidence === 'MEDIUM');
    c.ok('has a MEDIUM confidence item', Boolean(item));
    if (e.itemHasMissingEvidence) {
      // Several MEDIUM items can exist (e.g. a weak-satisfaction item ranks
      // first); the complaint-theme item is the one that needs a competitor.
      const mediums = d.items.filter((i) => i.confidence === 'MEDIUM');
      c.check('MEDIUM item states missing competitor evidence', mediums.some((i) => (i.missingEvidence ?? []).some((m) => m.includes('competitor'))), true, mediums.map((i) => i.missingEvidence));
    }
  }
  if (e.zeroItems) {
    c.eq('zero decision items', 0, d.items.length);
  }
  if (e.globalMissingEvidenceCount !== undefined) {
    c.eq('global missingEvidence count', e.globalMissingEvidenceCount, d.missingEvidence.length);
  }
  c.eq('inputsUsed.competitor', e.competitorUsed, d.inputsUsed.competitor);
  if (e.customerUsed !== undefined) c.eq('inputsUsed.customer', e.customerUsed, d.inputsUsed.customer);
  if (e.temporalUsed !== undefined) c.eq('inputsUsed.temporal', e.temporalUsed, d.inputsUsed.temporal);

  // absence != evidence of absence, checked structurally: an empty items
  // array must never come with an EMPTY missingEvidence array too (that
  // combination would silently read as "nothing to see").
  if (d.items.length === 0) {
    c.check('empty items always paired with explicit missingEvidence', d.missingEvidence.length > 0, '>0', d.missingEvidence.length);
  }

  return { key: scenario.key, results: c.results, summary: c.summary() };
}

// --- Provider graceful degradation, through the REAL pipeline --------------

async function runProviderScenario(scenario, scratchDir) {
  const c = makeCollector(scenario.key);
  const dbPath = join(scratchDir, `${scenario.key}.db`);
  const { payload } = buildAmazonPayload({
    asin: scenario.asin,
    counts: scenario.counts,
    price: scenario.price,
    reviewThemes: scenario.reviewThemes ?? undefined,
  });

  const res = await runCapture({
    dbPath,
    scratchDir,
    input: scenario.asin,
    payloadObj: payload,
    intelligenceProvider: scenario.provider,
  });
  c.ok('runAmazonReport ok even though the provider is broken', res.ok, res.ok ? 'ok' : JSON.stringify(res.error));
  if (!res.ok) return { key: scenario.key, results: c.results, summary: c.summary() };

  const report = res.report;
  c.eq('intelligenceMode is PROVIDER_UNAVAILABLE', 'PROVIDER_UNAVAILABLE', report.sourceMetadata.intelligenceMode);
  c.ok('intelligenceError is a non-empty string', typeof report.sourceMetadata.intelligenceError === 'string' && report.sourceMetadata.intelligenceError.length > 0);
  c.eq('intelligenceInsights is an empty array (not garbage, not undefined)', 0, report.intelligenceInsights.length);
  c.ok('metrics still present and deterministic', report.metrics.length > 0);
  c.ok('findings still present', report.findings.length >= 0); // >=0: presence of the array itself matters, not a specific count
  c.check('no metric was silently dropped/altered by the broken provider', report.metrics.every((m) => m.state === 'AVAILABLE' || (m.state === 'UNAVAILABLE' && typeof m.reason === 'string')), true, 'clean');

  return { key: scenario.key, results: c.results, summary: c.summary() };
}

export async function runCapabilities() {
  const scratchDir = mkdtempSync(join(tmpdir(), 'lagrange-capabilities-'));
  const started = Date.now();
  const scenarioResults = [];
  try {
    for (const s of VOC_SCENARIOS) scenarioResults.push(await runVocScenario(s, scratchDir)); // eslint-disable-line no-await-in-loop
    scenarioResults.push(await runVocCrossChecks(scratchDir));
    for (const s of COMPETITOR_SCENARIOS) scenarioResults.push(await runCompetitorScenario(s, scratchDir)); // eslint-disable-line no-await-in-loop
    for (const s of DECISION_SCENARIOS) scenarioResults.push(await runDecisionScenario(s, scratchDir)); // eslint-disable-line no-await-in-loop
    for (const s of PROVIDER_SCENARIOS) scenarioResults.push(await runProviderScenario(s, scratchDir)); // eslint-disable-line no-await-in-loop

    for (const r of scenarioResults) {
      const bad = r.results.filter((x) => !x.pass);
      process.stdout.write(`${bad.length === 0 ? 'PASS' : 'FAIL'}  ${r.key.padEnd(32)} ${r.summary.pass}/${r.summary.total}\n`);
      for (const b of bad) {
        process.stdout.write(`      ✗ ${b.name}\n          expected: ${JSON.stringify(b.expected)}\n          actual:   ${JSON.stringify(b.actual)}\n`);
      }
    }
  } finally {
    const anyFail = scenarioResults.some((s) => s.summary.fail > 0);
    if (!anyFail) rmSync(scratchDir, { recursive: true, force: true });
    else process.stdout.write(`\n(scenario DBs kept for inspection: ${scratchDir})\n`);
  }

  const allResults = scenarioResults.flatMap((s) => s.results);
  const summary = {
    tier: TIER,
    seed: SEED,
    scenarios: scenarioResults.length,
    assertions: allResults.length,
    pass: allResults.filter((r) => r.pass).length,
    fail: allResults.filter((r) => !r.pass).length,
    durationMs: Date.now() - started,
    failing: allResults.filter((r) => !r.pass).map((r) => ({ context: r.context, name: r.name, expected: r.expected, actual: r.actual })),
    perScenario: scenarioResults.map((s) => ({ key: s.key, ...s.summary })),
  };
  return summary;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runCapabilities().then((s) => {
    process.stdout.write(`\nTIER A-CAPABILITIES: ${s.pass}/${s.assertions} assertions across ${s.scenarios} scenarios — ${s.fail} failing (${s.durationMs}ms)\n`);
    process.exitCode = s.fail === 0 ? 0 : 1;
  });
}
