// TIER A runner — drives every golden scenario through Core's real pipeline
// (runAmazonReport, once per time point, against a disposable SQLite file),
// then checks Lagrange's output against the ground truth derived in
// scenarios/golden.js. Nothing here re-implements analysis.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GOLDEN, SEED, TIER } from './scenarios/golden.js';
import { buildAmazonPayload } from './lib/payload.js';
import { runCapture, classifiedHistory, metric, dbStats } from './lib/harness.js';
import { makeCollector } from './lib/checks.js';

function materialBucketCount(drivers) {
  return (drivers?.buckets ?? []).filter((b) => b.material).length;
}

export async function runScenario(scenario, scratchDir) {
  const c = makeCollector(scenario.key);
  const e = scenario.expect;
  const dbPath = join(scratchDir, `${scenario.key}.db`);
  const input = scenario.asin;

  const captures = [];
  for (let i = 0; i < scenario.points.length; i += 1) {
    const pt = scenario.points[i];
    const { payload } = buildAmazonPayload({
      asin: scenario.asin,
      title: scenario.title,
      brand: scenario.brand,
      marketplaceTag: scenario.marketplaceTag,
      counts: pt.counts,
      price: pt.price,
      listPrice: pt.listPrice,
      currency: pt.currency,
      omit: pt.omit,
      ratingOverride: pt.ratingOverride,
      inStock: pt.inStock,
    });
    // eslint-disable-next-line no-await-in-loop
    const res = await runCapture({ dbPath, scratchDir, input, payloadObj: payload });
    c.ok(`t${i + 1}: runAmazonReport ok`, res.ok, res.ok ? 'ok' : JSON.stringify(res.error));
    captures.push(res);
  }

  const firstRes = captures[0];
  const lastRes = captures[captures.length - 1];

  // ---- first-capture invariant -------------------------------------------
  c.eq('t1 changeSince is null', null, firstRes.report?.changeSince ?? null);
  c.eq('t1 metricHistory is null', null, firstRes.metricHistory ?? null);
  c.eq('t1 ratingTrajectory is null', null, firstRes.ratingTrajectory ?? null);
  c.eq('t1 satisfactionDrivers is null', null, firstRes.satisfactionDrivers ?? null);

  if (e.single) {
    c.eq('single capture only', 1, captures.length);
    return { key: scenario.key, results: c.results, summary: c.summary(), dbPath };
  }

  const report = lastRes.report;
  const mh = lastRes.metricHistory;
  const traj = lastRes.ratingTrajectory;
  const drivers = lastRes.satisfactionDrivers;
  const classified = classifiedHistory({ dbPath, listingId: lastRes.listing.id });

  // ---- whole-series: trends (metric-history) ----------------------------
  const mhByKey = new Map((mh?.metrics ?? []).map((m) => [m.key, m]));
  if (e.rating.assessable !== false) {
    c.eq('history: rating_quality trend', e.rating.trend, mhByKey.get('rating_quality')?.trend ?? 'MISSING');
  }
  if (e.satisfaction.assessable !== false) {
    c.eq('history: customer_satisfaction trend', e.satisfaction.trend, mhByKey.get('customer_satisfaction')?.trend ?? 'MISSING');
  }
  if (e.volume.assessable !== false) {
    c.eq('history: review_volume trend', e.volume.trend, mhByKey.get('review_volume')?.trend ?? 'MISSING');
  }
  if (e.price.assessable !== false) {
    c.eq('history: price_observation trend', e.price.trend, mhByKey.get('price_observation')?.trend ?? 'MISSING');
  }

  // ---- whole-series: gated direction via rating-trajectory `assessed` ----
  const trajByKey = new Map((traj?.signals ?? []).map((s) => [s.key, s]));
  if (e.rating.assessable !== false) {
    c.eq('trajectory: rating_quality assessed direction', e.rating.direction, trajByKey.get('rating_quality')?.assessed ?? 'MISSING');
  }
  if (e.satisfaction.assessable !== false) {
    c.eq('trajectory: customer_satisfaction assessed direction', e.satisfaction.direction, trajByKey.get('customer_satisfaction')?.assessed ?? 'MISSING');
  }
  c.eq('trajectory: health', e.trajectoryHealth, traj?.health ?? 'MISSING');

  // ---- last-capture metric tiers / states ------------------------------
  if (e.rating.assessable !== false && e.rating.assessableLast) {
    const rq = metric(report, 'rating_quality');
    c.eq('last: rating_quality AVAILABLE', 'AVAILABLE', rq?.state);
    c.eq('last: rating_quality tier', e.rating.tierLast, rq?.value?.tier);
  }
  if (e.satisfaction.assessable !== false && e.satisfaction.assessableLast) {
    const cs = metric(report, 'customer_satisfaction');
    c.eq('last: customer_satisfaction AVAILABLE', 'AVAILABLE', cs?.state);
    c.eq('last: customer_satisfaction tier', e.satisfaction.tierLast, cs?.value?.tier);
  }

  // ---- price coherence -------------------------------------------------
  const plp = metric(report, 'price_list_price_coherence');
  if (e.priceCoherenceLast === 'UNAVAILABLE') {
    c.eq('last: price_list_price_coherence UNAVAILABLE', true, plp?.state !== 'AVAILABLE');
  } else {
    c.eq('last: price_list_price_coherence classification', e.priceCoherenceLast, plp?.value?.classification);
  }

  // ---- satisfaction drivers -----------------------------------------------
  if (e.driversHeadline === null) {
    const okNull = drivers === null || drivers.headline === null;
    c.check('drivers: no material headline bucket', okNull, 'null or headline=null', drivers === null ? 'null' : JSON.stringify(drivers.headline));
  } else {
    c.ok('drivers: present', drivers, drivers ? 'object' : 'null');
    c.eq('drivers: headline star', e.driversHeadline.star, drivers?.headline?.star);
    c.eq('drivers: headline direction', e.driversHeadline.direction, drivers?.headline?.direction);
    c.eq('drivers: headline effect', e.driversHeadline.effect, drivers?.headline?.effect);
    c.eq('drivers: material bucket count', e.driversHeadline.materialCount, materialBucketCount(drivers));
  }

  // ---- no-fabrication invariant (every capture) ------------------------
  let fabricated = null;
  for (let i = 0; i < captures.length; i += 1) {
    for (const m of captures[i].report?.metrics ?? []) {
      if (m.state !== 'AVAILABLE' && m.value !== null && m.value !== undefined) {
        fabricated = `t${i + 1} ${m.key} value=${JSON.stringify(m.value)}`;
      }
      if (m.state !== 'AVAILABLE' && (typeof m.reason !== 'string' || m.reason.length === 0)) {
        fabricated = `t${i + 1} ${m.key} UNAVAILABLE without a reason`;
      }
    }
  }
  c.check('no-fabrication: UNAVAILABLE metrics carry null value + a reason', fabricated === null, 'no fabricated values', fabricated ?? 'clean');

  // ---- explicit UNAVAILABLE expectations at last capture ---------------
  for (const key of e.unavailableAtLast) {
    const m = metric(report, key);
    c.check(`last: ${key} is UNAVAILABLE with reason`, m != null && m.state !== 'AVAILABLE' && typeof m.reason === 'string' && m.reason.length > 0, 'UNAVAILABLE + reason', `${m?.state} / ${m?.reason ?? 'no reason'}`);
  }

  // ---- changeSince (analysis-diff, ungated) at last capture -----------
  const cs = report?.changeSince;
  if (e.lastStep && !e.lastStep.anyRawNumericDiff) {
    c.eq('changeSince: 0 changes when t(n-1)==t(n)', 0, cs?.changeCount ?? -1);
  } else if (e.lastStep) {
    c.check('changeSince: >=1 change when values moved', (cs?.changeCount ?? 0) >= 1, '>=1', cs?.changeCount ?? 0);
    if (e.lastStep.price === 'up' || e.lastStep.price === 'down') {
      c.ok('changeSince: includes a price_observation change', (cs?.changes ?? []).some((x) => x.key === 'price_observation'));
    }
    if (e.lastStep.rating === 'up' || e.lastStep.rating === 'down') {
      const rc = (cs?.changes ?? []).find((x) => x.key === 'rating_quality');
      c.check('changeSince: rating_quality change direction', rc?.direction === e.lastStep.rating, e.lastStep.rating, rc?.direction ?? 'MISSING');
    }
  }

  // ---- classified history (history-analyzer, gated) ------------------
  if (e.lastStep) {
    const s = classified.summary ?? {};
    c.eq('classified: has a baseline', true, classified.baseline != null);
    if (e.lastStep.identicalLastStep) {
      c.eq('classified: 0 material changes when t(n-1)==t(n)', 0, s.materialChangeCount ?? -1);
    }
    if (e.lastStep.expectPrimaryMaterial) {
      c.check('classified: >=1 material change when a primary signal moved', (s.materialChangeCount ?? 0) >= 1, '>=1', s.materialChangeCount ?? 0);
    }
    if (e.lastStep.favorable.length) {
      c.check('classified: >=1 favorable', (s.favorableCount ?? 0) >= 1, '>=1', s.favorableCount ?? 0, e.lastStep.favorable);
    }
    if (e.lastStep.unfavorable.length) {
      c.check('classified: >=1 unfavorable', (s.unfavorableCount ?? 0) >= 1, '>=1', s.unfavorableCount ?? 0, e.lastStep.unfavorable);
    }
    for (const key of e.lastStep.favorable) {
      const ch = (classified.changes ?? []).find((x) => x.key === key && x.material);
      c.check(`classified: ${key} marked favorable`, ch?.favorable === true, 'favorable=true', ch ? `favorable=${ch.favorable}` : 'no material change row');
    }
    for (const key of e.lastStep.unfavorable) {
      const ch = (classified.changes ?? []).find((x) => x.key === key && x.material);
      c.check(`classified: ${key} marked unfavorable`, ch?.favorable === false, 'favorable=false', ch ? `favorable=${ch.favorable}` : 'no material change row');
    }
  }

  // ---- mid-series availability transitions ----------------------------
  for (const key of e.availabilityTransitionKeys ?? []) {
    const series = mhByKey.get(key);
    const n = series?.availabilityTransitions?.length ?? 0;
    c.check(`history: ${key} records a mid-series availability transition`, n >= 1, '>=1 transition', n);
  }

  // ---- identity isolation: every persisted analysis is for THIS asin ---
  c.eq('identity: report externalId', scenario.asin, report?.identity?.externalId);

  return { key: scenario.key, results: c.results, summary: c.summary(), dbPath, captures: captures.length };
}

export async function runTierA() {
  const scratchDir = mkdtempSync(join(tmpdir(), 'lagrange-tierA-'));
  const started = Date.now();
  const scenarios = [];
  try {
    for (const scenario of GOLDEN) {
      // eslint-disable-next-line no-await-in-loop
      const r = await runScenario(scenario, scratchDir);
      scenarios.push(r);
      const bad = r.results.filter((x) => !x.pass);
      process.stdout.write(
        `${bad.length === 0 ? 'PASS' : 'FAIL'}  ${scenario.key.padEnd(28)} ${r.summary.pass}/${r.summary.total}\n`,
      );
      for (const b of bad) {
        process.stdout.write(`      ✗ ${b.name}\n          expected: ${JSON.stringify(b.expected)}\n          actual:   ${JSON.stringify(b.actual)}\n`);
      }
    }
  } finally {
    // keep dbs only if something failed, for inspection
    const anyFail = scenarios.some((s) => s.summary.fail > 0);
    if (!anyFail) rmSync(scratchDir, { recursive: true, force: true });
    else process.stdout.write(`\n(scenario DBs kept for inspection: ${scratchDir})\n`);
  }

  const allResults = scenarios.flatMap((s) => s.results);
  const summary = {
    tier: TIER,
    seed: SEED,
    scenarios: scenarios.length,
    assertions: allResults.length,
    pass: allResults.filter((r) => r.pass).length,
    fail: allResults.filter((r) => !r.pass).length,
    durationMs: Date.now() - started,
    failing: allResults.filter((r) => !r.pass).map((r) => ({ context: r.context, name: r.name, expected: r.expected, actual: r.actual })),
    perScenario: scenarios.map((s) => ({ key: s.key, ...s.summary })),
  };
  return summary;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runTierA().then((s) => {
    process.stdout.write(`\nTIER A: ${s.pass}/${s.assertions} assertions across ${s.scenarios} scenarios — ${s.fail} failing (${s.durationMs}ms)\n`);
    process.exitCode = s.fail === 0 ? 0 : 1;
  });
}
