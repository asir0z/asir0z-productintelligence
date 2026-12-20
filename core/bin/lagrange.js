#!/usr/bin/env node
import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { createProductIntelligenceRuntime } from '../src/application/runtime.js';

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (command !== 'analyze') {
    console.error('Usage: lagrange analyze <subject> [--capability <cap>] [--competitor <comp>] [--scope AUTO|FOCUSED|FULL] [--freshness REUSE|REFRESH|FORCE] [--plan] [--json]');
    process.exitCode = 2; // invalid
    return;
  }

  const input = args[1];
  if (!input || input.startsWith('--')) {
    console.error('Error: <subject> is required.');
    process.exitCode = 2;
    return;
  }

  let capabilities = [];
  let competitorInputs = [];
  let executionScope = 'AUTO';
  let freshnessPolicy = 'REUSE';
  let planOnly = false;
  let jsonOutput = false;
  let dbPath = undefined;

  for (let i = 2; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--capability') {
      capabilities.push(args[++i]);
    } else if (arg === '--competitor') {
      competitorInputs.push(args[++i]);
    } else if (arg === '--scope') {
      executionScope = args[++i];
    } else if (arg === '--freshness') {
      freshnessPolicy = args[++i];
    } else if (arg === '--plan') {
      planOnly = true;
    } else if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '--db') {
      dbPath = args[++i];
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exitCode = 2;
      return;
    }
  }

  const runtime = createProductIntelligenceRuntime({ dbPath });

  const result = await runProductIntelligence({
    input,
    competitorInputs,
    capabilities,
    executionScope,
    freshnessPolicy,
    planOnly,
    dbPath: runtime.dbPath,
    apifyToken: runtime.apifyToken,
    intelligenceProvider: runtime.intelligenceProvider,
    eventSink: runtime.eventSink,
    allowNewRun: runtime.allowNewRun,
    fixturePath: runtime.fixturePath,
    requestSource: 'cli'
  });

  if (!result.ok) {
    if (jsonOutput) {
      console.log(JSON.stringify(result.deliveryContract, null, 2));
    } else {
      console.error(`Execution failed: ${result.deliveryContract?.error?.message || 'Unknown error'}`);
    }
    const errCode = result.deliveryContract?.error?.code;
    if (errCode === 'NEEDS_CLARIFICATION' || errCode === 'INVALID_REQUEST') {
      process.exitCode = 2;
    } else {
      process.exitCode = 3; // execution failure
    }
    return;
  }

  if (jsonOutput) {
    if (planOnly) {
      console.log(JSON.stringify({
        acquisitionPlan: result.acquisitionPlan,
        analyticalPlan: result.analyticalPlan,
        deliveryContract: result.deliveryContract
      }, null, 2));
    } else {
      console.log(JSON.stringify(result.deliveryContract, null, 2));
    }
  } else {
    if (planOnly) {
      console.log(`Plan Only Mode`);
      console.log(`Subject Acquisition: ${result.acquisitionPlan.subject.acquisitionNeeded} (${result.acquisitionPlan.subject.reason})`);
      console.log(`Competitors: ${result.acquisitionPlan.competitors.length}`);
      console.log(`Expected Paid Calls: ${result.acquisitionPlan.providerCallsExpected}`);
      console.log(`Analytical Plan Stages:`);
      for (const stage of result.analyticalPlan.stages) {
        console.log(`  - ${stage.stage}: ${stage.status}`);
      }
    } else {
      console.log(`Success: Intelligence generated for ${input}`);
      console.log(`Analytics Status: ${result.deliveryContract.analytics?.executionStatus || 'N/A'}`);
      const stages = result.deliveryContract.analytics?.stagesCompleted || [];
      console.log(`Completed Stages: ${stages.join(', ')}`);
      if (result.deliveryContract.decisions && result.deliveryContract.decisions.primaryDecision) {
        console.log(`Primary Decision: [${result.deliveryContract.decisions.primaryDecision.classification}] ${result.deliveryContract.decisions.primaryDecision.observation}`);
      }
    }
  }

  process.exitCode = 0; // success or partial
}

main();
