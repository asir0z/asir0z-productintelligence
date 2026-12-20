import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiagnosticQuestion, createDiagnosticSignal, createDiagnosticResult } from '../src/domain/diagnostic.js';
import { runDiagnosticQuery } from '../src/analysis/diagnostic-analyzer.js';
import { createMetric } from '../src/domain/metric.js';
import { registerMetricDefinition } from '../src/domain/metric-registry.js';

test('diagnostic domain contracts', () => {
  const question = createDiagnosticQuestion({ targetMetricKey: 'customer_satisfaction', subject: 'B123' });
  assert.equal(question.targetMetricKey, 'customer_satisfaction');
  
  assert.throws(() => createDiagnosticQuestion({ targetMetricKey: 'unknown_metric', subject: 'B123' }), /Unknown verification metric key/);
  
  const signal = createDiagnosticSignal({
    targetMetricKey: 'customer_satisfaction',
    signalType: 'CUSTOMER_THEME',
    relationship: 'associated with a drop',
    strength: 'MODERATE'
  });
  
  assert.equal(signal.signalType, 'CUSTOMER_THEME');
  assert.equal(signal.temporalAlignment, 'UNKNOWN');
  
  // Forbidden causal language
  assert.throws(() => createDiagnosticSignal({
    targetMetricKey: 'customer_satisfaction',
    signalType: 'CUSTOMER_THEME',
    relationship: 'caused a drop'
  }), /Forbidden causal language/);
  
  const result = createDiagnosticResult({
    targetMetricKey: 'customer_satisfaction',
    targetObservation: null,
    signals: [signal]
  });
  
  assert.equal(result.causalClaimSupported, false);
});

test('diagnostic analyzer - supported query', () => {
  const metrics = [
    createMetric({ key: 'customer_satisfaction', state: 'AVAILABLE', value: { netSatisfaction: 0.8 } })
  ];
  const findings = [
    { finding_type: 'recurring_customer_complaint', claim: 'packaging issues', evidence_ids: ['ev1'] }
  ];
  
  const question = createDiagnosticQuestion({ targetMetricKey: 'customer_satisfaction', subject: 'B123' });
  const result = runDiagnosticQuery({ question, metrics, findings });
  
  assert.equal(result.signals.length, 1);
  assert.equal(result.signals[0].signalType, 'CUSTOMER_THEME');
  assert.match(result.signals[0].relationship, /candidate signal/);
  assert.equal(result.causalClaimSupported, false);
});

test('diagnostic analyzer - insufficient evidence', () => {
  const metrics = [
    createMetric({ key: 'customer_satisfaction', state: 'AVAILABLE', value: { netSatisfaction: 0.8 } })
  ];
  const findings = []; // No complaints
  
  const question = createDiagnosticQuestion({ targetMetricKey: 'customer_satisfaction', subject: 'B123' });
  const result = runDiagnosticQuery({ question, metrics, findings });
  
  assert.equal(result.signals.length, 0);
  assert.equal(result.limitations.length, 1);
  assert.match(result.limitations[0], /No recurring customer themes found/);
});

test('diagnostic analyzer - unavailable target metric', () => {
  const metrics = [
    createMetric({ key: 'customer_satisfaction', state: 'UNAVAILABLE', reason: 'No data' })
  ];
  
  const question = createDiagnosticQuestion({ targetMetricKey: 'customer_satisfaction', subject: 'B123' });
  const result = runDiagnosticQuery({ question, metrics, findings: [] });
  
  assert.equal(result.signals.length, 0);
  assert.match(result.limitations[0], /unavailable or insufficient/);
});
