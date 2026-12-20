export class ProductAnalyticsResult {
  constructor({
    productId,
    evidenceIds = [],
    capabilitiesRequested = [],
    executionStatus,
    descriptiveResult = null,
    diagnosticResult = null,
    segmentationResult = null,
    predictiveResult = null,
    causalResult = null,
    decisionResult = null,
    limitations = [],
    blockedStages = [],
    readinessAssessments = {},
    epistemicMaturity = 'BOUNDED'
  }) {
    if (!productId) {
      throw new Error("productId is required for ProductAnalyticsResult");
    }

    this.productId = productId;
    this.evidenceIds = evidenceIds;
    this.capabilitiesRequested = capabilitiesRequested;
    this.executionStatus = executionStatus; // 'COMPLETE', 'PARTIAL', 'BLOCKED'

    // Nested stages - clean assembly without duplication
    this.descriptive = descriptiveResult;
    this.diagnostic = diagnosticResult;
    this.segmentation = segmentationResult;
    this.predictive = predictiveResult;
    this.causal = causalResult;
    this.decision = decisionResult;

    this.limitations = limitations;
    this.blockedStages = blockedStages;
    this.readinessAssessments = readinessAssessments;
    this.epistemicMaturity = epistemicMaturity;
  }

  // Helper methods to query the result capabilities without null checking every time
  hasDescriptive() {
    return this.descriptive !== null;
  }

  hasDiagnostic() {
    return this.diagnostic !== null;
  }

  hasSegmentation() {
    return this.segmentation !== null;
  }

  hasPredictive() {
    return this.predictive !== null;
  }

  hasCausal() {
    return this.causal !== null;
  }

  hasDecision() {
    return this.decision !== null;
  }
}
