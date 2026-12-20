#!/usr/bin/env node
// Minimal developer/machine validation entry point — NOT the `pi` TUI.
//
//   node core/src/cli.js inspect-amazon  <url-or-asin> [--json] [--fixture <path>]
//   node core/src/cli.js report-amazon   <url-or-asin> [--json] [--fixture <path>] [--db <path>]
//   node core/src/cli.js history-amazon  <url-or-asin> [--json] [--db <path>]
//   node core/src/cli.js changes-amazon  <url-or-asin> [--json] [--fixture <path>] [--db <path>]
//   node core/src/cli.js import-operational <file> --source <label> --map <mapping.json>
//                                           [--format json|csv] [--dry-run] [--json] [--db <path>]
//   node core/src/cli.js import-funnel <file> --source <label> --map <mapping.json>
//                                      [--format json|csv] [--dry-run] [--json] [--db <path>]
//   node core/src/cli.js amazon-smoke-sales-traffic [--asin <childAsin>] [--month YYYY-MM]
//                                                  [--public-capture <path>]
//
// amazon-smoke-sales-traffic is the Phase 5 / Step 4 live read-only smoke
// (src/application/amazon-sales-traffic-smoke.js). It does nothing unless
// LAGRANGE_AMAZON_LIVE_SMOKE=1; secrets come only from the environment (there
// are no secret flags); it always uses an isolated temp database. stdout is
// the sanitized JSON result, stderr a one-line state; exit 0 SUCCESS, 3
// skipped (no opt-in), 1 any BLOCKED/TARGET_NOT_PRESENT state.
//
// import-operational and import-funnel are thin adapters over the local
// evidence imports (src/application/import-operational-file.js,
// src/application/import-storefront-funnel-file.js): they decode arguments,
// render the structured result, and map it to an exit code (0 imported or
// no-op, 1 rejected, 2 usage). They never acquire anything and never print
// record contents. See docs/operational-import.md and docs/funnel-import.md.
//
// Without --fixture, requires APIFY_TOKEN in the environment and will only
// reuse an existing completed Apify run's dataset (never starts a new,
// potentially billable run — that requires a separate, explicit opt-in this
// CLI does not expose).
//
// report-amazon runs the full identify -> acquire -> normalize -> persist ->
// analyze -> report pipeline through the same core execution boundary
// (src/application/run-amazon-report.js) the HTTP server (src/server.js)
// uses, in deterministic-only mode (null IntelligenceProvider) — no AI
// provider is wired into this CLI.
//
// history-amazon and changes-amazon are two distinct, deliberately separate
// read-only views over the same persisted analysis history — neither
// acquires anything (no token, no --fixture, no network):
//   - history-amazon returns the whole-trajectory metric history across every
//     persisted analysis of a listing (src/analysis/metric-history.js) —
//     first/last/min/max/trend per metric over N observations.
//   - changes-amazon returns a single deterministic diff of the latest
//     analysis against the one immediately before it
//     (src/application/compare-product-history.js), classified
//     favorable/unfavorable, with a baseline of null on a listing's first
//     analysis (not an error).
// They answer different questions ("how has this metric moved over time?"
// vs. "what changed since I last looked?") and are not aliases of each other.

import { initDb } from './persistence/db.js';
import { createRepository } from './persistence/repository.js';
import { createAmazonConnector } from './connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from './connectors/amazon/fixture-source.js';
import { createApifyAmazonSource } from './connectors/amazon/apify-source.js';
import { inspectAmazonProduct } from './application/inspect-amazon-product.js';
import { bootstrapDefaultContext } from './application/bootstrap-context.js';
import { runAmazonReport } from './application/run-amazon-report.js';
import { compareProductHistory } from './application/compare-product-history.js';
import { buildMetricHistory } from './analysis/metric-history.js';
import { listingCurrencyMarketplace, withCanonicalStoredCurrency } from './application/stored-currency.js';
import { assessRatingTrajectory } from './analysis/rating-trajectory.js';
import { assessSatisfactionDrivers } from './analysis/satisfaction-drivers.js';
import { detectMetricAnomalies } from './analysis/metric-anomalies.js';
import { importOperationalFile } from './application/import-operational-file.js';
import { importStorefrontFunnelFile } from './application/import-storefront-funnel-file.js';

async function runInspectAmazon({ input, connector, repo, tenant, store, channelAccount, jsonOutput }) {
  const result = await inspectAmazonProduct({
    input,
    connector,
    repo,
    tenantId: tenant.id,
    storeId: store.id,
    channelAccountId: channelAccount.id,
  });

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          listing: result.listing,
          evidenceCount: result.evidence.length,
          reviewCount: result.reviews.length,
          run: result.run,
          provenance: result.provenance,
        },
        null,
        2
      )
    );
  } else {
    console.log(`Listing:      ${result.listing.title ?? '(no title)'} (${result.listing.external_id})`);
    console.log(`Evidence:     ${result.evidence.length} rows`);
    console.log(`Reviews:      ${result.reviews.length} rows`);
    console.log(`Run status:   ${result.run.status}`);
    console.log(`Provenance:   ${result.provenance?.sourceReference ?? 'unknown'}`);
  }
}

// Goes through the same execution boundary (run-amazon-report.js) the HTTP
// server uses — report-amazon is a thin CLI adapter around it, not a
// separate implementation.
function printReportAmazon(result, jsonOutput) {
  if (jsonOutput) {
    console.log(JSON.stringify(result.report, null, 2));
    return;
  }
  const { summary, metrics, findings, sourceMetadata, changeSince } = result.report;
  console.log(`Listing:      ${summary.title ?? '(no title)'} (${result.listing.external_id})`);
  console.log(`Metrics:      ${summary.availableMetricCount}/${summary.metricCount} available`);
  for (const m of metrics) {
    console.log(`  - ${m.key}: ${m.state}${m.state === 'AVAILABLE' ? ' ' + JSON.stringify(m.value) : ' (' + m.reason + ')'}`);
  }
  console.log(`Findings:     ${findings.length}`);
  for (const f of findings) {
    console.log(`  - [${f.finding_type}] ${f.claim}`);
  }
  if (changeSince) {
    if (changeSince.changeCount === 0) {
      console.log(`Changes:      none since ${changeSince.previousGeneratedAt ?? 'previous analysis'}`);
    } else {
      console.log(`Changes:      ${changeSince.changeCount} since ${changeSince.previousGeneratedAt ?? 'previous analysis'}`);
      for (const c of changeSince.changes) {
        console.log(`  - ${c.summary}`);
      }
    }
  }
  if (result.metricHistory) {
    const h = result.metricHistory;
    const moving = h.metrics
      .filter((m) => m.observations >= 2 && m.netChange && m.netChange.direction !== 'flat')
      .map((m) => `${m.key} ${m.trend}`);
    console.log(
      `History:      ${h.analysisCount} analyses over ${h.spanHours ?? '?'}h` +
        (moving.length ? ` — moving: ${moving.join(', ')}` : ' — all tracked metrics flat')
    );
  }
  if (result.ratingTrajectory) {
    console.log(`Trajectory:   ${result.ratingTrajectory.health} — ${result.ratingTrajectory.rationale}`);
  }
  if (result.satisfactionDrivers?.headline) {
    console.log(`Drivers:      ${result.satisfactionDrivers.rationale}`);
  }
  console.log(`Intelligence: ${sourceMetadata.intelligenceMode} (provider: ${sourceMetadata.intelligenceProvider})`);
  if (sourceMetadata.warnings.length > 0) {
    console.log(`Warnings:     ${sourceMetadata.warnings.join('; ')}`);
  }
}

// history-amazon: whole-trajectory metric history, read-only, no acquisition.
async function runHistoryAmazon({ input, dbPath, jsonOutput }) {
  const db = initDb(dbPath);
  const repo = createRepository(db);
  try {
    const { channelAccount } = bootstrapDefaultContext(db, repo);
    const connector = createAmazonConnector({ source: null }); // identify() never touches source
    const identity = connector.identify(input);
    const listing = repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: identity.asin });

    if (!listing) {
      if (jsonOutput) {
        console.log(JSON.stringify({ externalId: identity.asin, history: null, reason: 'listing not found' }, null, 2));
      } else {
        console.log(`No listing found for ${identity.asin} — run report-amazon at least twice first.`);
      }
      return;
    }

    // newest-first from the repo; reversed = chronological insertion order.
    const marketplace = listingCurrencyMarketplace({ canonicalUrl: listing.canonical_url, marketplace: identity.marketplace });
    const analyses = repo
      .getAnalysesByListing(listing.id)
      .slice()
      .reverse()
      .map((row) => withCanonicalStoredCurrency(row, marketplace));
    const history = buildMetricHistory({ analyses });
    const trajectory = assessRatingTrajectory({ metricHistory: history });
    const drivers = assessSatisfactionDrivers({ analyses });
    const anomalies = detectMetricAnomalies({ analyses });

    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            externalId: identity.asin,
            listingId: listing.id,
            history,
            ratingTrajectory: trajectory,
            satisfactionDrivers: drivers,
            metricAnomalies: anomalies,
          },
          null,
          2
        )
      );
      return;
    }

    console.log(`Listing:      ${listing.title ?? '(no title)'} (${listing.external_id})`);
    if (!history) {
      console.log(`History:      ${analyses.length} analysis/analyses — need >= 2 for a trajectory.`);
      return;
    }
    console.log(
      `History:      ${history.analysisCount} analyses, ${history.firstAnalysisAt} → ${history.lastAnalysisAt}` +
        (history.spanHours !== null ? ` (${history.spanHours}h span)` : '')
    );
    if (trajectory) {
      console.log(`Trajectory:   ${trajectory.health} — ${trajectory.rationale}`);
    }
    if (drivers?.headline) {
      console.log(`Drivers:      ${drivers.rationale}`);
    }
    if (anomalies) {
      const judged = anomalies.checks.filter((c) => c.status === 'evaluated').length;
      console.log(`Anomalies:    ${anomalies.anomalyCount} found (${anomalies.latestAnomalyCount} at the latest observation; ${judged}/${anomalies.checks.length} checks evaluated)`);
      for (const a of anomalies.anomalies) {
        console.log(`  ! ${a.type}${a.latest ? ' [latest]' : ''} @ ${a.observedAt}: ${a.summary}`);
      }
    }
    for (const m of history.metrics) {
      if (m.observations < 2) {
        console.log(`  - ${m.key}: ${m.observations} observation(s) — ${m.trend}`);
        continue;
      }
      const unit = m.unit ? ` ${m.unit}` : '';
      const pct = m.netChange.pct !== null ? ` (${m.netChange.pct > 0 ? '+' : ''}${m.netChange.pct}%)` : '';
      console.log(
        `  - ${m.key}: ${m.first} → ${m.last}${unit} [${m.trend}], net ${m.netChange.abs > 0 ? '+' : ''}${m.netChange.abs}${pct}, min ${m.min} / max ${m.max} over ${m.observations} obs`
      );
    }
    for (const c of history.categorical) {
      if (c.changeCount === 0) {
        console.log(`  - ${c.key}: stable at ${JSON.stringify(c.current)} across ${history.analysisCount} analyses`);
      } else {
        console.log(`  - ${c.key}: ${c.changeCount} change(s), now ${JSON.stringify(c.current)} (${c.distinctValues} distinct)`);
        for (const t of c.timeline) {
          console.log(`      ${t.generatedAt}: ${JSON.stringify(t.value)}`);
        }
      }
    }
  } finally {
    db.close();
  }
}

// changes-amazon: report-amazon + "what materially changed since the previous
// persisted analysis of this same listing". The report run persists a fresh
// analysis; compareProductHistory then reads the latest two and diffs them
// deterministically. First ever run for a listing => baseline is null (not an
// error).
function printChanges(history, jsonOutput) {
  if (jsonOutput) {
    console.log(JSON.stringify(history, null, 2));
    return;
  }
  console.log(`History:      ${history.summary.note}`);
  if (!history.baseline) return;
  console.log(
    `Baseline:     ${history.baseline.generatedAt}  ->  current ${history.current.generatedAt}`
  );
  console.log(
    `Changes:      ${history.summary.materialChangeCount} material ` +
      `(${history.summary.favorableCount} favorable, ${history.summary.unfavorableCount} unfavorable) ` +
      `of ${history.summary.comparedMetricCount} compared`
  );
  for (const c of history.changes.filter((x) => x.material)) {
    if (c.transition) {
      console.log(`  - ${c.key}: ${c.transition} (${c.reason})`);
    } else {
      const pct = c.pctChange !== null ? ` ${c.pctChange > 0 ? '+' : ''}${c.pctChange}%` : '';
      const fav = c.favorable === true ? 'favorable' : c.favorable === false ? 'UNFAVORABLE' : 'neutral';
      console.log(`  - ${c.key}: ${c.previous.value} -> ${c.current.value}${pct} [${fav}]`);
    }
  }
}

function flagValue(args, name) {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function printLocalImport(result, jsonOutput) {
  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const t = result.telemetry;
  console.log(`Source:              ${result.provenance?.source ?? '-'} (${result.provenance?.sourceFile ?? '-'}, ${result.provenance?.format ?? '-'})`);
  console.log(`Batch status:        ${t.batchStatus}${t.dryRun ? ' (dry run — nothing persisted)' : ''}`);
  console.log(`Records read:        ${t.recordsRead}`);
  console.log(`Records validated:   ${t.recordsValidated}`);
  console.log(`Records imported:    ${t.recordsImported}${t.dryRun ? ` (would import ${t.recordsPlanned})` : ''}`);
  console.log(`Skipped (idempotent): ${t.recordsSkippedIdempotent}`);
  console.log(`Records rejected:    ${t.recordsRejected}`);
  for (const e of result.errors) {
    const where = [e.recordRef, e.field].filter(Boolean).join(', ');
    console.log(`  [${e.code}]${where ? ` ${where}:` : ''} ${e.message}`);
  }
}

const LOCAL_IMPORTERS = {
  'import-operational': importOperationalFile,
  'import-funnel': importStorefrontFunnelFile,
};

function runLocalImport({ command, filePath, rest, dbPath }) {
  const jsonOutput = rest.includes('--json');
  const format = flagValue(rest, '--format');
  const source = flagValue(rest, '--source');
  const mappingPath = flagValue(rest, '--map');
  if (!filePath || !source || !mappingPath || (format !== undefined && format !== 'json' && format !== 'csv')) {
    console.error(`Usage: node core/src/cli.js ${command} <file> --source <label> --map <mapping.json> [--format json|csv] [--dry-run] [--json] [--db <path>]`);
    process.exitCode = 2;
    return;
  }
  let result;
  try {
    result = LOCAL_IMPORTERS[command]({ filePath, format, source, mappingPath, dbPath, dryRun: rest.includes('--dry-run') });
  } catch {
    console.error('Failed: [IMPORT_FAILED] the import could not be executed');
    process.exitCode = 1;
    return;
  }
  printLocalImport(result, jsonOutput);
  if (result.status !== 'SUCCESS') process.exitCode = 1;
}

async function main() {
  const [command, input, ...rest] = process.argv.slice(2);
  const jsonOutput = rest.includes('--json');
  const fixtureIdx = rest.indexOf('--fixture');
  const fixturePath = fixtureIdx >= 0 ? rest[fixtureIdx + 1] : null;
  const dbFlagIdx = rest.indexOf('--db');
  // --db wins if given; otherwise PI_DB_PATH lets a test (or ad-hoc run)
  // point at a disposable database instead of the shared dev DB.
  const dbPath = (dbFlagIdx >= 0 ? rest[dbFlagIdx + 1] : undefined) ?? (process.env.PI_DB_PATH || undefined);

  if (command === 'amazon-smoke-sales-traffic') {
    const args = [input, ...rest].filter((a) => a !== undefined);
    const { runAmazonSalesTrafficSmoke } = await import('./application/amazon-sales-traffic-smoke.js');
    const result = await runAmazonSalesTrafficSmoke({
      targetChildAsin: flagValue(args, '--asin'),
      targetMonth: flagValue(args, '--month'),
      publicCapturePath: flagValue(args, '--public-capture') ?? null,
    });
    console.log(JSON.stringify(result, null, 2));
    console.error(`amazon-smoke-sales-traffic: ${result.state}${result.error ? ` [${result.error.code}]` : ''}`);
    process.exitCode = result.state === 'SUCCESS' ? 0 : result.state === 'SKIPPED_NO_OPT_IN' ? 3 : 1;
    return;
  }

  if (LOCAL_IMPORTERS[command]) {
    runLocalImport({ command, filePath: input, rest, dbPath });
    return;
  }

  if (command === 'report-amazon' && input) {
    const result = await runAmazonReport({ input, fixturePath, dbPath, requestSource: 'cli' });
    if (!result.ok) {
      console.error(`Failed: [${result.error.code}] ${result.error.message}`);
      process.exitCode = 1;
      return;
    }
    printReportAmazon(result, jsonOutput);
    return;
  }

  if (command === 'history-amazon' && input) {
    await runHistoryAmazon({ input, dbPath, jsonOutput });
    return;
  }

  if (command === 'changes-amazon' && input) {
    const result = await runAmazonReport({ input, fixturePath, dbPath, requestSource: 'cli' });
    if (!result.ok) {
      console.error(`Failed: [${result.error.code}] ${result.error.message}`);
      process.exitCode = 1;
      return;
    }
    if (!jsonOutput) printReportAmazon(result, false);
    const changes = compareProductHistory({ listingId: result.listing.id, dbPath });
    printChanges(changes, jsonOutput);
    return;
  }

  if (command !== 'inspect-amazon' || !input) {
    console.error(
      'Usage: node core/src/cli.js <inspect-amazon|report-amazon|history-amazon|changes-amazon> <url-or-asin> [--json] [--fixture <path>] [--db <path>]\n' +
      '       node core/src/cli.js <import-operational|import-funnel> <file> --source <label> --map <mapping.json> [--format json|csv] [--dry-run] [--json] [--db <path>]'
    );
    process.exitCode = 1;
    return;
  }

  const db = initDb(dbPath);
  const repo = createRepository(db);
  const { tenant, store, channelAccount } = bootstrapDefaultContext(db, repo);

  const source = fixturePath
    ? createFixtureAmazonSource(fixturePath)
    : createApifyAmazonSource({ token: process.env.APIFY_TOKEN ?? null });
  const connector = createAmazonConnector({ source });

  try {
    await runInspectAmazon({ input, connector, repo, tenant, store, channelAccount, jsonOutput });
  } catch (err) {
    console.error(`Failed: [${err.code ?? 'ERROR'}] ${err.message}`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

main();
