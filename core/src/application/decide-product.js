// Decision Intelligence orchestration: converges Product+Temporal (via
// analyzeAmazonProduct on the subject, unchanged), Competitor (an optional
// N-way comparison against `competitorInputs`, reusing comparison-analyzer.js
// directly — no re-analysis of the subject), and Voice of Customer (already
// inside the subject's own analysis) into synthesizeDecisions()'s
// deterministic output. Mirrors run-amazon-report.js / compare-products.js's
// shape/error contract: never throws, always a returned { ok, ... } value.
import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { createAmazonConnector } from '../connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../connectors/amazon/fixture-source.js';
import { createApifyAmazonSource } from '../connectors/amazon/apify-source.js';
import { analyzeAmazonProduct, isSavedAnalysisStale, reanalyzeStoredListing } from './analyze-product.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { compareListings } from '../analysis/comparison-analyzer.js';
import { createComparisonResult } from '../domain/comparison-result.js';
import { synthesizeDecisions } from '../analysis/decision-analyzer.js';
import { nowIso } from '../domain/ids.js';
import { createRunId, emitEvent } from '../observability/events.js';
import { planAcquisition } from './acquisition-planner.js';

export async function decideAmazonProduct({
  input,
  competitorInputs = [],
  executionScope = 'FULL',
  freshnessPolicy = 'REUSE',
  capabilities = [],
  maxReviews = undefined,
  fixturePath = null,
  competitorFixturePaths = null, // array parallel to competitorInputs, or null
  allowNewRun = false,
  requestId = null,
  requestSource,
  dbPath = undefined,
  apifyToken = process.env.APIFY_TOKEN ?? null,
  intelligenceProvider = undefined,
  eventSink = undefined,
}) {
  if (!requestSource) {
    throw new Error('decideAmazonProduct requires a requestSource (e.g. "cli", "http")');
  }

  const runId = createRunId();
  const startedAt = nowIso();
  emitEvent({ runId, requestId, requestSource, stage: 'decide', startedAt, outcome: 'in_progress' }, eventSink);

  const makeConnector = (fp) => {
    const source = fp
      ? createFixtureAmazonSource(fp)
      : createApifyAmazonSource({ token: apifyToken, ...(maxReviews !== undefined ? { maxReviews } : {}) });
    return createAmazonConnector({ source });
  };

  const db = initDb(dbPath);
  const repo = createRepository(db);
  const { tenant, store, channelAccount } = bootstrapDefaultContext(db, repo);

  let planError = null;
  let plan;
  try {
    plan = planAcquisition({
      subjectInput: input,
      competitorInputs,
      executionScope,
      freshnessPolicy,
      capabilities,
      repo,
      channelAccountId: channelAccount.id,
      allowNewRun,
    });
  } catch (e) {
    planError = e;
    plan = { providerCallsExpected: 0, subject: { reason: 'INVALID_INPUT' }, competitors: [] };
  }

  const telemetry = {
    acquisition: {
      planned: plan.providerCallsExpected,
      attempted: 0,
      succeeded: 0,
      failed: 0,
      cacheReused: 0,
      outOfScope: 0,
      avoidedByReuse: 0,
    },
    model: {
      attempted: 0,
      succeeded: 0,
      failed: 0,
    },
    // Local re-analyses of reused listings whose saved analysis predates
    // locally imported evidence. Never an acquisition: no provider call.
    analysis: {
      localReanalyzed: 0,
    },
    planReconciliation: 'MATCHED'
  };

  let wrappedIntelligenceProvider = undefined;
  if (intelligenceProvider && intelligenceProvider.name !== 'null') {
    wrappedIntelligenceProvider = {
      name: intelligenceProvider.name,
      async analyze(context) {
        telemetry.model.attempted++;
        try {
          const res = await intelligenceProvider.analyze(context);
          telemetry.model.succeeded++;
          return res;
        } catch (e) {
          telemetry.model.failed++;
          throw e;
        }
      }
    };
  } else {
    wrappedIntelligenceProvider = intelligenceProvider;
  }

  // REUSE must not return a stale analysis: if local evidence changed since
  // the saved analysis, recompute it locally (no connector) before reading.
  const refreshStaleSavedAnalysis = async (listingId) => {
    if (!isSavedAnalysisStale({ repo, listingId })) return;
    await reanalyzeStoredListing({
      repo,
      listingId,
      ...(wrappedIntelligenceProvider ? { intelligenceProvider: wrappedIntelligenceProvider } : {}),
    });
    telemetry.analysis.localReanalyzed++;
  };

  try {
    if (planError) {
      throw planError;
    }

    let subjectResult;
    if (plan.subject.reason === 'INVALID_INPUT') {
      throw new Error('Invalid subject input');
    }

    if (plan.subject.reason === 'OUT_OF_SCOPE') {
      telemetry.acquisition.outOfScope++;
    } else if (!plan.subject.acquisitionNeeded && plan.subject.existingListingId) {
      telemetry.acquisition.cacheReused++;
      if (plan.subject.reason === 'CACHE_REUSED') {
        telemetry.acquisition.avoidedByReuse++;
      }
      // O1 invariant preserved: read existing canonical analysis
      await refreshStaleSavedAnalysis(plan.subject.existingListingId);
      const { readSavedReport } = await import('./read-saved-report.js');
      const saved = readSavedReport({ listingId: plan.subject.existingListingId, dbPath });
      subjectResult = {
        listing: repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: plan.subject.identifier }),
        findings: saved.reportModel.findings,
        metrics: saved.reportModel.metrics,
        ratingTrajectory: saved.ratingTrajectory,
        reportModel: saved.reportModel,
      };
    } else {
      telemetry.acquisition.attempted++;
      try {
        subjectResult = await analyzeAmazonProduct({
          input: plan.subject.input,
          connector: makeConnector(fixturePath),
          repo,
          tenantId: tenant.id,
          storeId: store.id,
          channelAccountId: channelAccount.id,
          acquireOptions: plan.subject.acquireOptions,
          ...(wrappedIntelligenceProvider ? { intelligenceProvider: wrappedIntelligenceProvider } : {}),
        });
        telemetry.acquisition.succeeded++;
      } catch (err) {
        telemetry.acquisition.failed++;
        throw err;
      }
    }

    let comparison = null;
    const competitorErrors = [];
    let competitorResults = [];

    for (let i = 0; i < plan.competitors.length; i += 1) {
      const compPlan = plan.competitors[i];
      if (compPlan.reason === 'INVALID_INPUT') {
        competitorErrors.push({ input: compPlan.input, code: 'INVALID_INPUT', message: 'Invalid ASIN or URL' });
        continue;
      }
      if (compPlan.reason === 'OUT_OF_SCOPE') {
        telemetry.acquisition.outOfScope++;
        continue;
      }
      if (compPlan.reason === 'DUPLICATE_SUBJECT') {
        competitorErrors.push({ input: compPlan.input, code: 'DUPLICATE_SUBJECT', message: 'this competitor identifies the same listing as the subject or an earlier competitor' });
        continue;
      }

      const fp = Array.isArray(competitorFixturePaths) ? (competitorFixturePaths[i] ?? null) : competitorFixturePaths;

      try {
        let result;
        if (!compPlan.acquisitionNeeded && compPlan.existingListingId) {
          telemetry.acquisition.cacheReused++;
          if (compPlan.reason === 'CACHE_REUSED') {
            telemetry.acquisition.avoidedByReuse++;
          }
          await refreshStaleSavedAnalysis(compPlan.existingListingId);
          const { readSavedReport } = await import('./read-saved-report.js');
          const saved = readSavedReport({ listingId: compPlan.existingListingId, dbPath });
          result = {
            listing: repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: compPlan.identifier }),
            findings: saved.reportModel.findings,
            metrics: saved.reportModel.metrics,
            ratingTrajectory: saved.ratingTrajectory,
            reportModel: saved.reportModel,
          };
        } else {
          telemetry.acquisition.attempted++;
          result = await analyzeAmazonProduct({
            input: compPlan.input,
            connector: makeConnector(fp),
            repo,
            tenantId: tenant.id,
            storeId: store.id,
            channelAccountId: channelAccount.id,
            acquireOptions: compPlan.acquireOptions,
          });
          telemetry.acquisition.succeeded++;
        }
        competitorResults.push(result);
      } catch (err) {
        telemetry.acquisition.failed++;
        competitorErrors.push({ input: compPlan.input, code: err.code ?? 'ERROR', message: err.message });
      }
    }

    if (competitorResults.length > 0) {
      const subjects = [subjectResult, ...competitorResults].map((r) => ({
        id: r.listing.id,
        label: r.listing.title ?? r.listing.external_id,
        metrics: r.metrics,
      }));
      const { dimensions } = compareListings({ subjects });
      comparison = createComparisonResult({
        subjects: subjects.map((s) => ({ id: s.id, label: s.label })),
        dimensions,
      });
    }

    const decision = synthesizeDecisions({
      subject: { id: subjectResult.listing.id, findings: subjectResult.findings, metrics: subjectResult.metrics },
      comparison,
      ratingTrajectory: subjectResult.ratingTrajectory,
    });

    const finishedAt = nowIso();
    emitEvent(
      { runId, requestId, requestSource, stage: 'decide', startedAt, finishedAt, outcome: 'success', decisionId: decision.id },
      eventSink
    );

    // Resolve cited IDs into the same safe projection exposed by the evidence
    // endpoint. This lets downstream exports render real evidence without
    // leaking listing/snapshot IDs or provider/fixture source references.
    const evidence = {};
    for (const result of [subjectResult, ...competitorResults]) {
      for (const id of result.reportModel.evidence?.citedEvidenceIds ?? []) {
        const row = repo.getEvidence(id);
        if (!row || row.sensitivity !== 'PUBLIC') continue;
        evidence[id] = {
          evidenceType: row.evidence_type,
          rawValue: row.raw_value,
          normalizedValue: row.normalized_value,
          confidence: row.confidence,
          sourceType: row.source_type,
          capturedAt: row.captured_at,
        };
      }
    }

    // Reconcile plan vs actual
    if (telemetry.acquisition.attempted !== telemetry.acquisition.planned) {
      telemetry.planReconciliation = 'UNPLANNED_EXTERNAL_CALL';
    } else if (telemetry.acquisition.failed > 0) {
      telemetry.planReconciliation = 'EXECUTION_FAILURE';
    } else {
      telemetry.planReconciliation = 'MATCHED';
    }

    return {
      evidence,
      ok: true,
      runId,
      acquisitionPlan: plan,
      telemetry,
      decision,
      subjectReport: subjectResult.reportModel,
      comparison,
      competitorErrors,
    };
  } catch (err) {
    const finishedAt = nowIso();
    emitEvent(
      { runId, requestId, requestSource, stage: 'error', startedAt, finishedAt, outcome: 'failure', errorClass: err.code ?? err.name ?? 'ERROR' },
      eventSink
    );
    // Reconcile plan vs actual
    if (telemetry.acquisition.attempted !== telemetry.acquisition.planned) {
      telemetry.planReconciliation = 'UNPLANNED_EXTERNAL_CALL';
    } else if (telemetry.acquisition.failed > 0) {
      telemetry.planReconciliation = 'EXECUTION_FAILURE';
    } else {
      telemetry.planReconciliation = 'MATCHED';
    }
    return { ok: false, runId, error: { code: err.code ?? 'ERROR', message: err.message }, acquisitionPlan: plan, telemetry };
  } finally {
    db.close();
  }
}
