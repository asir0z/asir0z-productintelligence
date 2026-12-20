// Decision Intelligence: deterministic (non-AI) synthesis over the outputs
// of the other three families — Product+Temporal (metrics/findings/
// ratingTrajectory), Competitor (a ComparisonResult), Voice of Customer
// (findings + customer_theme_coverage). Produces DecisionItems in the exact
// shape the mission specified: observation -> evidence -> context ->
// temporal signal -> opportunity -> confidence -> missing evidence -> next
// best information.
//
// Hard rule this file exists to enforce: absence of evidence must never
// become evidence of absence. Missing competitor/customer/temporal input is
// recorded explicitly (globally, and per-item where relevant) — it is never
// silently read as "no problem there."
import { DECISION_CLASSIFICATIONS, createDecisionItem, createDecisionOutput } from '../domain/decision-output.js';

export const DECISION_ANALYZER_ID = 'decision-v1';

function metricByKey(metrics, key) {
  return metrics.find((m) => m.key === key) ?? null;
}

function findingsOfType(findings, type) {
  return findings.filter((f) => (f.finding_type ?? f.findingType) === type);
}

// Finds a dimension where `subjectId` is NOT the leader on a
// higher_favorable-polarity satisfaction/rating dimension — i.e. a rival is
// ahead. Returns null if no comparison, no such dimension, or the dimension
// is not AVAILABLE. `leaderLabel` resolves the leader's raw listing id
// (dim.leaderSubjectId — an internal database primary key, never fit for
// human-facing prose) to the human-readable label ComparisonResult already
// carries in `comparison.subjects` — found via a real rendered-browser
// usability pass, where the raw UUID showed up verbatim in generated text.
function findCompetitorDisadvantage(comparison, subjectId) {
  if (!comparison) return null;
  for (const key of ['customer_satisfaction', 'rating_quality']) {
    const dim = comparison.dimensions.find((d) => d.key === key);
    if (dim && dim.state === 'AVAILABLE') {
      const subjectVal = dim.values?.find((v) => v.subjectId === subjectId);
      if (subjectVal && subjectVal.deltaClassification === 'DISADVANTAGE') {
        const leaderSubject = comparison.subjects?.find((s) => s.id === dim.leaderSubjectId);
        const leaderVal = dim.values?.find((v) => v.subjectId === dim.leaderSubjectId);
        return { ...dim, leaderLabel: leaderSubject?.label ?? leaderVal?.label ?? 'a competitor' };
      }
    }
  }
  return null;
}

function complaintItems({ subject, comparison, ratingTrajectory }) {
  const complaints = findingsOfType(subject.findings, 'recurring_customer_complaint');
  const temporalSignal = ratingTrajectory?.health === 'eroding' ? ratingTrajectory.rationale : null;

  return complaints.map((finding) => {
    const findingEvidenceIds = finding.evidence_ids ?? finding.evidenceIds ?? [];
    const disadvantage = findCompetitorDisadvantage(comparison, subject.id);

    if (disadvantage) {
      return createDecisionItem({
        classification: 'WEAKNESS',
        expectedOutcome: 'Subsequent observations show fewer negative theme signals and no further deterioration in the related metric.',
        verificationMetricKeys: ['customer_theme_coverage', disadvantage.key],
        observation: finding.claim,
        evidenceIds: Array.from(new Set([...findingEvidenceIds, ...disadvantage.evidenceIds])),
        context: `On "${disadvantage.label}", "${disadvantage.leaderLabel}" leads this subject by ${disadvantage.gap}; this subject trails on the same dimension the complaint theme relates to.`,
        temporalSignal,
        opportunity: `Investigate and address the underlying cause of this recurring complaint — a competitor currently shows a stronger position on "${disadvantage.label}".`,
        confidence: 'HIGH',
        missingEvidence: [],
        nextBestInformation: [],
        sourceDomains: ['product', 'customer', 'competitor', ...(temporalSignal ? ['temporal'] : [])],
        messageKey: 'complaint_disadvantage',
        messageParams: {
          dimensionKey: disadvantage.key,
          dimensionLabel: disadvantage.label,
          leaderLabel: disadvantage.leaderLabel,
          gap: disadvantage.gap,
          ...(temporalSignal ? { ratingTrajectory } : {}),
        },
      });
    }

    if (!comparison) {
      return createDecisionItem({
        classification: 'WEAKNESS',
        expectedOutcome: 'Subsequent observations show fewer negative theme signals.',
        verificationMetricKeys: ['customer_theme_coverage'],
        observation: finding.claim,
        evidenceIds: findingEvidenceIds,
        context: null,
        temporalSignal,
        opportunity: 'Investigate this recurring complaint theme — its relative commercial severity cannot yet be gauged against competitors.',
        confidence: 'MEDIUM',
        missingEvidence: ['no competitor comparison was provided for this synthesis pass'],
        nextBestInformation: ['run a Competitor Intelligence comparison against known rivals on this same dimension'],
        sourceDomains: ['product', 'customer', ...(temporalSignal ? ['temporal'] : [])],
        messageKey: 'complaint_no_comparison',
        messageParams: temporalSignal ? { ratingTrajectory } : null,
      });
    }

    return createDecisionItem({
      classification: 'WEAKNESS',
      expectedOutcome: 'Subsequent observations show fewer negative theme signals.',
      verificationMetricKeys: ['customer_theme_coverage'],
      observation: finding.claim,
      evidenceIds: findingEvidenceIds,
      context: 'A competitor comparison was available but did not show a clear rival advantage on a related dimension.',
      temporalSignal,
      opportunity: 'Investigate this recurring complaint theme on its own merits — it is not yet linked to a competitive gap.',
      confidence: 'MEDIUM',
      missingEvidence: [],
      nextBestInformation: [],
      sourceDomains: ['product', 'customer', 'competitor', ...(temporalSignal ? ['temporal'] : [])],
      messageKey: 'complaint_no_advantage',
      messageParams: temporalSignal ? { ratingTrajectory } : null,
    });
  });
}

function weakSatisfactionItem({ subject, ratingTrajectory }) {
  const satisfaction = metricByKey(subject.metrics, 'customer_satisfaction');
  if (!satisfaction || satisfaction.state !== 'AVAILABLE') return null;
  if (satisfaction.value.tier !== 'weak' && satisfaction.value.tier !== 'poor') return null;

  const themeCoverage = metricByKey(subject.metrics, 'customer_theme_coverage');
  const missingEvidence = [];
  const nextBestInformation = [];
  if (!themeCoverage || themeCoverage.state !== 'AVAILABLE') {
    missingEvidence.push('no customer review-theme evidence captured — the rating split shows dissatisfaction but not WHY');
    nextBestInformation.push('acquire a fresh capture once review-theme evidence becomes available, to identify the specific cause');
  }

  const satisfiedPct = Math.round(satisfaction.value.satisfiedShare * 100);
  const dissatisfiedPct = Math.round(satisfaction.value.dissatisfiedShare * 100);
  return createDecisionItem({
    classification: 'WEAKNESS',
    expectedOutcome: 'Customer satisfaction tier improves or stabilizes without further deterioration.',
    verificationMetricKeys: ['customer_satisfaction'],
    observation: `Customer satisfaction signal is ${satisfaction.value.tier}: ${satisfiedPct}% satisfied, ${dissatisfiedPct}% dissatisfied.`,
    evidenceIds: satisfaction.evidenceIds,
    context: null,
    temporalSignal: ratingTrajectory?.health === 'eroding' ? ratingTrajectory.rationale : null,
    opportunity: 'Investigate root causes behind the weak satisfied/dissatisfied split.',
    confidence: 'MEDIUM',
    missingEvidence,
    nextBestInformation,
    sourceDomains: ['product', ...(ratingTrajectory?.health === 'eroding' ? ['temporal'] : [])],
    messageKey: 'weak_satisfaction',
    messageParams: {
      tier: satisfaction.value.tier,
      satisfiedPct,
      dissatisfiedPct,
      ...(ratingTrajectory?.health === 'eroding' ? { ratingTrajectory } : {}),
    },
  });
}

function temporalOnlyItem({ subject, ratingTrajectory, alreadyCovered }) {
  if (alreadyCovered || !ratingTrajectory || ratingTrajectory.health !== 'eroding') return null;
  const anchor = metricByKey(subject.metrics, 'customer_satisfaction') ?? metricByKey(subject.metrics, 'rating_quality');
  if (!anchor || !anchor.evidenceIds?.length) return null;

  return createDecisionItem({
    observation: ratingTrajectory.rationale,
    evidenceIds: anchor.evidenceIds,
    context: null,
    temporalSignal: ratingTrajectory.rationale,
    opportunity: 'Investigate what changed recently (product, listing, fulfillment, or market conditions) that could explain the declining trajectory.',
    confidence: 'MEDIUM',
    missingEvidence: [],
    nextBestInformation: [],
    sourceDomains: ['product', 'temporal'],
    messageKey: 'temporal_only',
    messageParams: { ratingTrajectory },
  });
}

function findCompetitorAdvantage(comparison, subjectId) {
  if (!comparison) return null;
  for (const key of ['customer_satisfaction', 'rating_quality']) {
    const dim = comparison.dimensions.find((d) => d.key === key);
    if (dim && dim.state === 'AVAILABLE') {
      const subjectVal = dim.values?.find((v) => v.subjectId === subjectId);
      if (subjectVal && subjectVal.deltaClassification === 'ADVANTAGE') {
        return { ...dim };
      }
    }
  }
  return null;
}

function praiseItems({ subject, comparison, ratingTrajectory }) {
  const praises = findingsOfType(subject.findings, 'recurring_customer_praise');
  const temporalSignal = ratingTrajectory?.health === 'improving' ? ratingTrajectory.rationale : null;

  return praises.map((finding) => {
    const findingEvidenceIds = finding.evidence_ids ?? finding.evidenceIds ?? [];
    const advantage = findCompetitorAdvantage(comparison, subject.id);

    if (advantage) {
      return createDecisionItem({
        classification: 'ADVANTAGE',
        expectedOutcome: 'Subsequent observations maintain this positive theme and competitive lead.',
        verificationMetricKeys: ['customer_theme_coverage', advantage.key],
        observation: finding.claim,
        evidenceIds: Array.from(new Set([...findingEvidenceIds, ...advantage.evidenceIds])),
        context: `On "${advantage.label}", this subject leads competitors by ${advantage.gap}; the positive customer theme aligns with this advantage.`,
        temporalSignal,
        opportunity: `Highlight this recurring customer praise in positioning to reinforce the existing competitive advantage on "${advantage.label}".`,
        confidence: 'HIGH',
        missingEvidence: [],
        nextBestInformation: [],
        sourceDomains: ['product', 'customer', 'competitor', ...(temporalSignal ? ['temporal'] : [])],
        messageKey: 'praise_advantage',
        messageParams: {
          dimensionKey: advantage.key,
          dimensionLabel: advantage.label,
          gap: advantage.gap,
          ...(temporalSignal ? { ratingTrajectory } : {}),
        },
      });
    }

    return createDecisionItem({
      classification: 'OPPORTUNITY',
      expectedOutcome: 'Subsequent observations maintain this positive theme.',
      verificationMetricKeys: ['customer_theme_coverage'],
      observation: finding.claim,
      evidenceIds: findingEvidenceIds,
      context: comparison ? 'A competitor comparison was available but did not establish a clear competitive lead on a related dimension.' : null,
      temporalSignal,
      opportunity: 'Consider leveraging this recurring customer praise in product positioning or marketing.',
      confidence: 'MEDIUM',
      missingEvidence: comparison ? [] : ['no competitor comparison was provided for this synthesis pass'],
      nextBestInformation: comparison ? [] : ['run a Competitor Intelligence comparison against known rivals to see if this represents a true market advantage'],
      sourceDomains: ['product', 'customer', ...(comparison ? ['competitor'] : []), ...(temporalSignal ? ['temporal'] : [])],
      messageKey: comparison ? 'praise_no_advantage' : 'praise_no_comparison',
      messageParams: temporalSignal ? { ratingTrajectory } : null,
    });
  });
}

function advantageItems({ subject, comparison, ratingTrajectory, coveredDimensionKeys = new Set() }) {
  if (!comparison) return [];
  const temporalSignal = ratingTrajectory?.health === 'improving' ? ratingTrajectory.rationale : null;
  const items = [];

  for (const key of ['customer_satisfaction', 'rating_quality']) {
    if (coveredDimensionKeys.has(key)) continue;
    const dim = comparison.dimensions.find((d) => d.key === key);
    if (dim && dim.state === 'AVAILABLE') {
      const subjectVal = dim.values?.find((v) => v.subjectId === subject.id);
      if (subjectVal && subjectVal.deltaClassification === 'ADVANTAGE') {
        items.push(createDecisionItem({
          classification: 'ADVANTAGE',
          expectedOutcome: `Maintains the competitive lead on ${dim.label}.`,
          verificationMetricKeys: [dim.key],
          observation: `This subject leads competitors on "${dim.label}" by ${dim.gap}.`,
          evidenceIds: dim.evidenceIds,
          context: null,
          temporalSignal,
          opportunity: `Protect this competitive lead on "${dim.label}".`,
          confidence: 'MEDIUM',
          missingEvidence: [],
          nextBestInformation: [],
          sourceDomains: ['product', 'competitor', ...(temporalSignal ? ['temporal'] : [])],
          messageKey: 'pure_advantage',
          messageParams: {
            dimensionKey: dim.key,
            dimensionLabel: dim.label,
            gap: dim.gap,
            ...(temporalSignal ? { ratingTrajectory } : {}),
          },
        }));
      }
    }
  }
  return items;
}

// subject: { id, findings, metrics, customerThemes }
// comparison: a ComparisonResult (from compareListings) whose subjects
//   include `subject.id`, or null if no Competitor Intelligence input exists.
// ratingTrajectory: assessRatingTrajectory()'s output, or null if the
//   listing has fewer than 2 analyses.
export function synthesizeDecisions({ subject, comparison = null, ratingTrajectory = null }) {
  if (!subject || typeof subject.id !== 'string' || !Array.isArray(subject.metrics) || !Array.isArray(subject.findings)) {
    throw new Error('synthesizeDecisions requires a subject with an id, metrics array, and findings array');
  }

  const praises = praiseItems({ subject, comparison, ratingTrajectory });
  const coveredDimensions = new Set(
    praises
      .filter((p) => p.classification === 'ADVANTAGE')
      .flatMap((p) => p.messageParams?.dimensionKey ? [p.messageParams.dimensionKey] : [])
  );
  const advantages = advantageItems({ subject, comparison, ratingTrajectory, coveredDimensionKeys: coveredDimensions });

  const items = [
    ...complaintItems({ subject, comparison, ratingTrajectory }),
    ...praises,
    ...advantages,
    weakSatisfactionItem({ subject, ratingTrajectory }),
  ].filter(Boolean);

  const temporal = temporalOnlyItem({ subject, ratingTrajectory, alreadyCovered: items.length > 0 });
  if (temporal) items.push(temporal);

  // Operational return rate (imported seller evidence) only ever narrows the
  // complaint knowledge gap when it is actually AVAILABLE — an UNAVAILABLE
  // metric leaves the gap exactly as stated below.
  const returnRate = metricByKey(subject.metrics, 'return_rate');
  const returnRateAvailable = Boolean(returnRate && returnRate.state === 'AVAILABLE');

  // Storefront funnel rates (imported first-party evidence) narrow the praise
  // behavior gap only where AVAILABLE. They are aggregate product-period
  // outcomes: they observe buyer behavior, never attribute it to a theme.
  const funnelRates = [
    ['session_to_purchase_rate', 'session-to-purchase', 'purchases', 'sessions'],
    ['view_to_cart_rate', 'view-to-cart', 'add-to-carts', 'product views'],
  ]
    .map(([key, label, numeratorLabel, denominatorLabel]) => ({ metric: metricByKey(subject.metrics, key), key, label, numeratorLabel, denominatorLabel }))
    .filter(({ metric }) => metric && metric.state === 'AVAILABLE');

  // V5 Step 6: Assign priority based on domain rules
  for (const item of items) {
    const reasons = [];
    let isHigh = false;
    let isMedium = false;

    if (item.messageKey?.startsWith('complaint_')) {
      reasons.push('RECURRING_NEGATIVE_CUSTOMER_SIGNAL');
      if (item.messageKey === 'complaint_disadvantage') {
        reasons.push('COMPETITIVE_DISADVANTAGE');
        isHigh = true;
      } else {
        isMedium = true;
      }
    } else if (item.messageKey === 'weak_satisfaction') {
      reasons.push('WEAK_SATISFACTION_SIGNAL');
      isHigh = true;
    } else if (item.messageKey?.startsWith('praise_')) {
      reasons.push('RECURRING_POSITIVE_CUSTOMER_SIGNAL');
      if (item.messageKey === 'praise_advantage') {
        reasons.push('COMPETITIVE_ADVANTAGE');
      }
      isMedium = true; // Opportunities are MEDIUM
    } else if (item.messageKey === 'pure_advantage') {
      reasons.push('COMPETITIVE_ADVANTAGE');
    } else if (item.messageKey === 'temporal_only') {
      reasons.push('ERODING_TRAJECTORY');
      isMedium = true;
    }

    if (item.temporalSignal && item.messageKey !== 'temporal_only') {
      if (ratingTrajectory?.health === 'eroding') {
        reasons.push('ERODING_TRAJECTORY');
      } else if (ratingTrajectory?.health === 'improving') {
        reasons.push('IMPROVING_TRAJECTORY');
      }
    }

    // Assign final priority
    if (isHigh || reasons.includes('COMPETITIVE_DISADVANTAGE')) {
      item.priority = 'HIGH';
    } else if (isMedium || item.classification === 'WEAKNESS' || item.classification === 'OPPORTUNITY') {
      item.priority = 'MEDIUM';
    } else {
      item.priority = 'LOW'; // pure advantage is LOW priority (doesn't need immediate attention)
    }
    item.priorityReasons = reasons;

    // V5 Step 7: Assign Decision Sufficiency and Knowledge Gaps
    if (item.messageKey === 'complaint_disadvantage' || item.messageKey === 'complaint_no_advantage' || item.messageKey === 'complaint_no_comparison') {
      item.decisionSufficiency = 'PARTIAL';
      if (returnRateAvailable) {
        // Returns are aggregated, not attributed by reason: the rate scales
        // the complaint commercially but does not prove it causes returns.
        const { ratio, returns, sales } = returnRate.value;
        item.evidenceIds = Array.from(new Set([...item.evidenceIds, ...returnRate.evidenceIds]));
        item.verificationMetricKeys = [...item.verificationMetricKeys, 'return_rate'];
        item.sourceDomains = [...item.sourceDomains, 'operational'];
        item.knowledgeGaps = [`Operational return rate is ${ratio}% (${returns} returned of ${sales} sold across imported periods), but returns are not attributed by reason; whether this complaint theme drives them is unproven.`];
        item.nextBestInformation.push('acquire return-reason attribution to determine whether returns are driven by this complaint theme');
      } else {
        item.knowledgeGaps = ['Return/damage-rate or operational incidence evidence is unavailable; the complaint theme is supported but its true commercial scale is unknown.'];
        item.nextBestInformation.push('acquire operational return/damage-rate metrics to determine if the review theme represents a broad operational failure or a vocal minority');
      }
    } else if (item.messageKey?.startsWith('praise_')) {
      item.decisionSufficiency = 'PARTIAL';
      if (funnelRates.length > 0) {
        const observed = funnelRates.map(({ metric, label, numeratorLabel, denominatorLabel }) => {
          const { rate, numerator, denominator } = metric.value;
          return `${label} rate ${Math.round(rate * 10000) / 100}% (${numerator} ${numeratorLabel} of ${denominator} ${denominatorLabel})`;
        });
        item.evidenceIds = Array.from(new Set([...item.evidenceIds, ...funnelRates.flatMap(({ metric }) => metric.evidenceIds)]));
        item.verificationMetricKeys = [...item.verificationMetricKeys, ...funnelRates.map(({ key }) => key)];
        item.sourceDomains = [...item.sourceDomains, 'storefront'];
        item.knowledgeGaps = [`Storefront funnel behavior is observed across imported periods (${observed.join('; ')}), but these aggregate outcomes are not attributed to this praised theme; whether it influences buyer behavior is unproven, and preference lift remains unmeasured.`];
        item.nextBestInformation.push('acquire controlled comparison or experiment evidence to determine whether this praised attribute affects buyer behavior; preference lift requires an experiment or survey');
      } else {
        item.knowledgeGaps = ['Conversion, engagement, and preference-lift evidence are unavailable; the positive theme exists but its actual impact on buyer behavior is unproven.'];
        item.nextBestInformation.push('acquire conversion or engagement metrics to validate whether emphasizing this attribute drives material business value');
      }
    } else {
      item.decisionSufficiency = 'SUFFICIENT'; // Default fallback for other items
    }
  }

  // Rank deterministically: HIGH > MEDIUM > LOW, then a semantic tie-break.
  // IDENTITY != RANKING: item ids are random per synthesis and never decide
  // order, so the same evidence always yields the same order.
  const priorityScore = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  items.sort((a, b) => {
    const scoreDiff = priorityScore[b.priority] - priorityScore[a.priority];
    if (scoreDiff !== 0) return scoreDiff;
    return compareDecisionSortKeys(decisionSortKey(a), decisionSortKey(b));
  });

  const themeCoverage = metricByKey(subject.metrics, 'customer_theme_coverage');
  const customerAvailable = Boolean(themeCoverage && themeCoverage.state === 'AVAILABLE');
  const temporalAvailable = Boolean(ratingTrajectory && ratingTrajectory.health !== 'insufficient_data');

  const missingEvidence = [];
  const nextBestInformation = [];
  if (!comparison) {
    missingEvidence.push('no competitor comparison was provided for this synthesis pass');
    nextBestInformation.push('run a Competitor Intelligence comparison against known rivals');
  }
  if (!customerAvailable) {
    missingEvidence.push('no customer review-theme evidence captured for this product');
    nextBestInformation.push('acquire review-theme evidence via a fresh capture');
  }
  if (!temporalAvailable) {
    missingEvidence.push('no temporal trajectory available yet (fewer than 2 analyses, or none material)');
    nextBestInformation.push('re-capture this listing later to build trajectory history');
  }

  // Determine aggregate decision sufficiency
  let aggregateSufficiency = 'SUFFICIENT';
  if (items.length > 0) {
    if (items.some(i => i.decisionSufficiency === 'INSUFFICIENT')) {
      aggregateSufficiency = 'INSUFFICIENT';
    } else if (items.some(i => i.decisionSufficiency === 'PARTIAL')) {
      aggregateSufficiency = 'PARTIAL';
    }
  } else if (missingEvidence.length > 0) {
    aggregateSufficiency = 'PARTIAL'; // No items found, but evidence is missing
  }

  const decisionOutput = createDecisionOutput({
    listingId: subject.id,
    items,
    decisionSufficiency: aggregateSufficiency,
    knowledgeGaps: [], // Global knowledge gaps can be empty or derived from global missingEvidence
    missingEvidence,
    nextBestInformation,
    inputsUsed: {
      product: true,
      competitor: Boolean(comparison),
      customer: customerAvailable,
      temporal: temporalAvailable,
    },
  });

  return { ...decisionOutput, analyzerId: DECISION_ANALYZER_ID };
}

// Semantic tie-break among equal-priority items: canonical classification
// order, then message template, then the evidence-derived observation text.
// No random id, timestamp, or insertion order. Compared by code unit, not
// locale, so the order is the same on every machine.
export function decisionSortKey(item) {
  const classIndex = DECISION_CLASSIFICATIONS.indexOf(item.classification);
  return [
    String(classIndex === -1 ? DECISION_CLASSIFICATIONS.length : classIndex).padStart(2, '0'),
    item.messageKey ?? '',
    item.observation ?? '',
    (item.verificationMetricKeys ?? []).join(','),
  ];
}

function compareDecisionSortKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}
