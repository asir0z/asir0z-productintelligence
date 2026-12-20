export const CAPABILITY_CONTRACT = {
  PRODUCT_OVERVIEW: { subjectRequired: true, competitorsRequired: false, historyRequired: false, modelRequirement: 'NOT_REQUIRED' },
  PRICE_INTELLIGENCE: { subjectRequired: true, competitorsRequired: false, historyRequired: false, modelRequirement: 'NOT_REQUIRED' },
  RATING_INTELLIGENCE: { subjectRequired: true, competitorsRequired: false, historyRequired: false, modelRequirement: 'NOT_REQUIRED' },
  CUSTOMER_SATISFACTION: { subjectRequired: true, competitorsRequired: false, historyRequired: false, modelRequirement: 'NOT_REQUIRED' },
  VOICE_OF_CUSTOMER: { subjectRequired: true, competitorsRequired: false, historyRequired: false, modelRequirement: 'NOT_REQUIRED' },
  TRAJECTORY: { subjectRequired: true, competitorsRequired: false, historyRequired: true, modelRequirement: 'NOT_REQUIRED' },
  COMPETITIVE_INTELLIGENCE: { subjectRequired: true, competitorsRequired: true, historyRequired: false, modelRequirement: 'NOT_REQUIRED' },
  DECISION_INTELLIGENCE: { subjectRequired: true, competitorsRequired: false, historyRequired: false, modelRequirement: 'OPTIONAL' },
  FULL_PRODUCT_INTELLIGENCE: { subjectRequired: true, competitorsRequired: true, historyRequired: true, modelRequirement: 'OPTIONAL' },
};

export function resolveCapabilities(requestedCapabilities = []) {
  if (!requestedCapabilities || requestedCapabilities.length === 0) {
    return {
      subjectRequired: true,
      competitorsRequired: true,
      historyRequired: true,
      modelRequirement: 'OPTIONAL',
      reasons: ['No specific capabilities requested; assuming FULL_PRODUCT_INTELLIGENCE scope defaults'],
      resolvedCapabilities: ['FULL_PRODUCT_INTELLIGENCE'],
    };
  }

  const unique = [...new Set(requestedCapabilities)].filter(c => CAPABILITY_CONTRACT[c]);
  if (unique.length === 0) {
    return {
      subjectRequired: true,
      competitorsRequired: true,
      historyRequired: true,
      modelRequirement: 'OPTIONAL',
      reasons: ['No recognized capabilities; falling back to FULL_PRODUCT_INTELLIGENCE defaults'],
      resolvedCapabilities: ['FULL_PRODUCT_INTELLIGENCE'],
    };
  }

  let subjectRequired = false;
  let competitorsRequired = false;
  let historyRequired = false;
  let modelRequirement = 'NOT_REQUIRED';
  const reasons = [];

  for (const cap of unique) {
    const def = CAPABILITY_CONTRACT[cap];
    if (def.subjectRequired && !subjectRequired) {
      subjectRequired = true;
      reasons.push(`${cap} requires subject evidence`);
    }
    if (def.competitorsRequired && !competitorsRequired) {
      competitorsRequired = true;
      reasons.push(`${cap} requires competitor evidence`);
    }
    if (def.historyRequired && !historyRequired) {
      historyRequired = true;
      reasons.push(`${cap} requires historical trajectory evidence`);
    }
    
    if (def.modelRequirement === 'REQUIRED' && modelRequirement !== 'REQUIRED') {
      modelRequirement = 'REQUIRED';
      reasons.push(`${cap} strictly requires an LLM provider`);
    } else if (def.modelRequirement === 'OPTIONAL' && modelRequirement === 'NOT_REQUIRED') {
      modelRequirement = 'OPTIONAL';
      reasons.push(`${cap} optionally utilizes an LLM provider`);
    }
  }

  // Capability union must be deterministic and order-independent, which is satisfied by iterating a Set
  // and performing boolean OR operations.
  
  return {
    subjectRequired,
    competitorsRequired,
    historyRequired,
    modelRequirement,
    reasons,
    resolvedCapabilities: unique.sort(), // deterministic order
  };
}
