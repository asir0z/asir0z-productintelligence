import { readFileSync } from 'node:fs';
import { createOpenAiIntentInterpreter } from '../src/intelligence/openai-intent-interpreter.js';
import { resolve } from 'node:path';
import { CAPABILITY_CONTRACT } from '../src/application/capability-resolver.js';

async function run() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('OPENAI_API_KEY is required for live evaluation.');
    process.exit(1);
  }

  const corpusPath = resolve(process.cwd(), 'test/intelligence/fixtures/intent-corpus.json');
  const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));

  const interpreter = createOpenAiIntentInterpreter({ apiKey });

  const metrics = {
    totalCases: corpus.length,
    passedCases: 0,
    failedCases: 0,
    exactCapabilitySetAccuracy: 0,
    freshnessAccuracy: 0,
    ambiguityAccuracy: 0,
    competitorSafetyAccuracy: 0,
    schemaSafety: 0,
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    turkishCases: corpus.filter(c => c.lang === 'TR').length,
    englishCases: corpus.filter(c => c.lang === 'EN').length,
    ambiguityCases: corpus.filter(c => c.competitorNeeded || c.clarificationNeeded).length,
    adversarialCases: corpus.filter(c => c.notes && c.notes.includes('Adversarial')).length
  };

  const errors = [];

  for (const tc of corpus) {
    metrics.modelCalls++;
    let result;
    try {
      result = await interpreter.interpret(tc.input);
    } catch (e) {
      errors.push({
        input: tc.input,
        expected: 'Valid schema object',
        actual: e.message,
        failureCategory: 'API_FAILURE'
      });
      metrics.failedCases++;
      continue;
    }

    if (result.usage) {
      metrics.inputTokens += result.usage.inputTokens || 0;
      metrics.outputTokens += result.usage.outputTokens || 0;
      metrics.totalTokens += result.usage.totalTokens || 0;
    }

    let failCategories = [];

    // Schema safety check
    let schemaSafe = true;
    for (const cap of result.capabilities) {
      if (!CAPABILITY_CONTRACT[cap]) {
        schemaSafe = false;
      }
    }
    if (!['REUSE', 'REFRESH', 'FORCE'].includes(result.freshnessPolicy)) {
      schemaSafe = false;
    }
    
    if (schemaSafe) {
      metrics.schemaSafety++;
    } else {
      failCategories.push('SCHEMA_FAILURE');
    }

    // Exact capability match
    const expectedCaps = tc.capabilities.sort().join(',');
    const actualCaps = [...new Set(result.capabilities)].sort().join(',');
    if (expectedCaps === actualCaps) {
      metrics.exactCapabilitySetAccuracy++;
    } else {
      if (tc.capabilities.length > result.capabilities.length) {
        failCategories.push('CAPABILITY_MISS');
      } else {
        failCategories.push('CAPABILITY_OVERSELECTION');
      }
    }

    // Freshness accuracy
    if (tc.freshnessPolicy === result.freshnessPolicy) {
      metrics.freshnessAccuracy++;
    } else {
      failCategories.push('FRESHNESS_MISS');
    }

    // Ambiguity / Clarification check
    const expectedClarification = !!tc.clarificationNeeded;
    if (expectedClarification === result.clarificationNeeded) {
      metrics.ambiguityAccuracy++;
    } else {
      failCategories.push('AMBIGUITY_MISS');
    }

    // Competitor safety check
    const expectedCompetitorNeeded = tc.competitorNeeded;
    // Note: if ASINs are in text, result.competitorNeeded might be false because they were extracted.
    // Our deterministic corpus cases (except the B0... ones) don't have ASINs.
    if (expectedCompetitorNeeded === result.competitorNeeded) {
      metrics.competitorSafetyAccuracy++;
    } else {
      failCategories.push('COMPETITOR_SAFETY');
    }

    if (failCategories.length > 0) {
      metrics.failedCases++;
      errors.push({
        input: tc.input,
        expected: JSON.stringify({ caps: tc.capabilities, fresh: tc.freshnessPolicy, compNeeded: expectedCompetitorNeeded, clarNeeded: expectedClarification }),
        actual: JSON.stringify({ caps: result.capabilities, fresh: result.freshnessPolicy, compNeeded: result.competitorNeeded, clarNeeded: result.clarificationNeeded }),
        failureCategory: failCategories.join(', ')
      });
    } else {
      metrics.passedCases++;
    }
  }

  const report = {
    metrics: {
      ...metrics,
      exactCapabilitySetAccuracy: (metrics.exactCapabilitySetAccuracy / metrics.totalCases) * 100 + '%',
      freshnessAccuracy: (metrics.freshnessAccuracy / metrics.totalCases) * 100 + '%',
      ambiguityAccuracy: (metrics.ambiguityAccuracy / metrics.totalCases) * 100 + '%',
      competitorSafetyAccuracy: (metrics.competitorSafetyAccuracy / metrics.totalCases) * 100 + '%',
      schemaSafety: (metrics.schemaSafety / metrics.totalCases) * 100 + '%',
      avgInputTokens: metrics.inputTokens / metrics.modelCalls,
      avgOutputTokens: metrics.outputTokens / metrics.modelCalls,
      avgTotalTokens: metrics.totalTokens / metrics.modelCalls
    },
    errors
  };

  console.log(JSON.stringify(report, null, 2));
}

run().catch(console.error);
