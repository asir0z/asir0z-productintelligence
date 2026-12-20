import { parseAmazonInput } from '../connectors/amazon/amazon-input.js';
import { resolveCapabilities } from './capability-resolver.js';

export function planAcquisition({
  subjectInput,
  competitorInputs = [],
  executionScope = 'AUTO', // AUTO, FOCUSED, FULL
  freshnessPolicy = 'REUSE', // REUSE, REFRESH, FORCE
  capabilities = [], // Requested semantic capabilities
  repo,
  channelAccountId,
  allowNewRun = false,
}) {
  const capabilityContext = resolveCapabilities(capabilities);

  const plan = {
    subject: null,
    competitors: [],
    providerCallsExpected: 0,
    capabilityContext, // Expose resolved capabilities to caller
  };

  const getStatus = (input, isSubject) => {
    let asin;
    try {
      asin = parseAmazonInput(input).asin;
    } catch (e) {
      return {
        input,
        identifier: null,
        required: isSubject,
        reusableEvidenceAvailable: false,
        acquisitionNeeded: false,
        reason: 'INVALID_INPUT',
        acquireOptions: null,
      };
    }

    let isOutOfScope = false;
    
    if (!isSubject) {
      if (executionScope === 'FOCUSED') {
        // "constrain acquisition to subject unless the explicitly requested capability logically requires supplied competitor evidence"
        if (capabilities.length === 0 || !capabilityContext.competitorsRequired) {
          isOutOfScope = true;
        }
      } else if (executionScope === 'AUTO') {
        // "derive acquisition scope from requested semantic capabilities"
        if (!capabilityContext.competitorsRequired) {
          isOutOfScope = true;
        }
      }
      // FULL executionScope overrides capability competitor non-requirements (legacy/explicit full behavior)
    }

    if (isOutOfScope) {
      return {
        input,
        identifier: asin,
        required: false,
        reusableEvidenceAvailable: false,
        acquisitionNeeded: false,
        reason: 'OUT_OF_SCOPE',
        acquireOptions: null,
      };
    }

    const existing = repo.getListingByExternalId({ channelAccountId, externalId: asin });
    const hasLocal = !!existing;

    let acquisitionNeeded = false;
    let reason = '';
    let acquireOptions = { allowNewRun: false, preferExisting: true };

    if (freshnessPolicy === 'FORCE') {
      acquisitionNeeded = true;
      reason = 'FORCED_REFRESH';
      acquireOptions = { allowNewRun: true, preferExisting: false };
    } else if (freshnessPolicy === 'REFRESH') {
      acquisitionNeeded = true;
      reason = 'REFRESH_REQUESTED';
      acquireOptions = { allowNewRun: true, preferExisting: true };
    } else {
      // REUSE
      if (hasLocal) {
        acquisitionNeeded = false;
        reason = 'CACHE_REUSED';
        acquireOptions = { allowNewRun: false, preferExisting: true };
      } else {
        acquisitionNeeded = true;
        reason = 'MISSING_EVIDENCE';
        acquireOptions = { allowNewRun, preferExisting: true };
      }
    }

    return {
      input,
      identifier: asin,
      required: true,
      reusableEvidenceAvailable: hasLocal,
      acquisitionNeeded,
      reason,
      acquireOptions,
      existingListingId: hasLocal ? existing.id : null,
    };
  };

  plan.subject = getStatus(subjectInput, true);
  if (plan.subject.acquisitionNeeded) {
    plan.providerCallsExpected++;
  }

  const seenAsins = new Set();
  if (plan.subject.identifier) {
    seenAsins.add(plan.subject.identifier);
  }

  for (const compInput of competitorInputs) {
    const compPlan = getStatus(compInput, false);
    if (compPlan.reason === 'INVALID_INPUT' || compPlan.reason === 'OUT_OF_SCOPE') {
      plan.competitors.push(compPlan);
      continue;
    }

    if (seenAsins.has(compPlan.identifier)) {
      compPlan.acquisitionNeeded = false;
      compPlan.reason = 'DUPLICATE_SUBJECT';
      compPlan.acquireOptions = null;
    } else {
      seenAsins.add(compPlan.identifier);
      if (compPlan.acquisitionNeeded) {
        plan.providerCallsExpected++;
      }
    }
    plan.competitors.push(compPlan);
  }

  if (capabilities.length > 0 && capabilityContext.competitorsRequired && seenAsins.size <= 1) {
     const err = new Error('Capability logically requires competitor evidence, but no valid distinct competitors were supplied.');
     err.code = 'NEEDS_CLARIFICATION';
     throw err;
  }

  return plan;
}
