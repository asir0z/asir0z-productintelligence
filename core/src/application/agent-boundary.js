import { CAPABILITY_CONTRACT, resolveCapabilities } from './capability-resolver.js';
import { parseAmazonInput } from '../connectors/amazon/amazon-input.js';
import { decideAmazonProduct } from './decide-product.js';

export async function processAgentRequest({
  request,
  intentInterpreter = null,
  ...decideOptions
}) {
  let structuredRequest;
  const intentModelTelemetry = { attempted: 0, succeeded: 0, failed: 0 };

  if (typeof request === 'string') {
    if (!intentInterpreter) {
      throw new Error('Intent interpreter required for natural language requests');
    }
    intentModelTelemetry.attempted++;
    try {
      structuredRequest = await intentInterpreter.interpret(request);
      intentModelTelemetry.succeeded++;
      if (structuredRequest.usage) {
        intentModelTelemetry.usage = structuredRequest.usage;
      }
    } catch (err) {
      intentModelTelemetry.failed++;
      return { ok: false, error: { code: 'MODEL_ERROR', message: err.message }, telemetry: { intentModel: intentModelTelemetry } };
    }
  } else {
    structuredRequest = request;
  }

  if (!structuredRequest || typeof structuredRequest !== 'object') {
    return { ok: false, error: { code: 'MALFORMED_OUTPUT', message: 'Structured request must be an object' }, telemetry: { intentModel: intentModelTelemetry } };
  }

  if (structuredRequest.clarificationNeeded || structuredRequest.requirement === 'NEEDS_CLARIFICATION') {
    return { ok: false, requirement: 'NEEDS_CLARIFICATION', telemetry: { intentModel: intentModelTelemetry } };
  }
  if (structuredRequest.competitorNeeded || structuredRequest.requirement === 'NEEDS_COMPETITOR') {
    return { ok: false, requirement: 'NEEDS_COMPETITOR', telemetry: { intentModel: intentModelTelemetry } };
  }

  const {
    subjectInput,
    competitors = [],
    capabilities = [],
    executionScope = 'AUTO',
    freshnessPolicy = 'REUSE',
  } = structuredRequest;

  if (!subjectInput) {
    return { ok: false, error: { code: 'MISSING_SUBJECT', message: 'Subject input is required' }, telemetry: { intentModel: intentModelTelemetry } };
  }

  try {
    parseAmazonInput(subjectInput);
  } catch (e) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Invalid subject input' }, telemetry: { intentModel: intentModelTelemetry } };
  }

  if (!Array.isArray(capabilities)) {
    return { ok: false, error: { code: 'MALFORMED_OUTPUT', message: 'Capabilities must be an array' }, telemetry: { intentModel: intentModelTelemetry } };
  }

  const uniqueCaps = [...new Set(capabilities)].sort();
  for (const cap of uniqueCaps) {
    if (!CAPABILITY_CONTRACT[cap]) {
      return { ok: false, error: { code: 'UNKNOWN_CAPABILITY', message: `Unknown capability: ${cap}` }, telemetry: { intentModel: intentModelTelemetry } };
    }
  }

  if (!Array.isArray(competitors)) {
    return { ok: false, error: { code: 'MALFORMED_OUTPUT', message: 'Competitors must be an array' }, telemetry: { intentModel: intentModelTelemetry } };
  }

  const uniqueCompetitors = [...new Set(competitors)];
  for (const comp of uniqueCompetitors) {
    try {
      parseAmazonInput(comp);
    } catch (e) {
      return { ok: false, error: { code: 'INVALID_COMPETITOR', message: `Invalid competitor input: ${comp}` }, telemetry: { intentModel: intentModelTelemetry } };
    }
  }

  const capContext = resolveCapabilities(uniqueCaps);
  if (capContext.competitorsRequired && uniqueCompetitors.length === 0) {
    return { ok: false, requirement: 'NEEDS_COMPETITOR', telemetry: { intentModel: intentModelTelemetry } };
  }

  if (!['AUTO', 'FOCUSED', 'FULL'].includes(executionScope)) {
    return { ok: false, error: { code: 'INVALID_SCOPE', message: 'Invalid execution scope' }, telemetry: { intentModel: intentModelTelemetry } };
  }
  if (!['REUSE', 'REFRESH', 'FORCE'].includes(freshnessPolicy)) {
    return { ok: false, error: { code: 'INVALID_FRESHNESS', message: 'Invalid freshness policy' }, telemetry: { intentModel: intentModelTelemetry } };
  }

  const result = await decideAmazonProduct({
    input: subjectInput,
    competitorInputs: uniqueCompetitors,
    capabilities: uniqueCaps,
    executionScope,
    freshnessPolicy,
    ...decideOptions,
  });

  if (result.telemetry) {
    result.telemetry.intentModel = intentModelTelemetry;
  } else {
    result.telemetry = { intentModel: intentModelTelemetry };
  }

  return result;
}
