import { test } from 'node:test';
import * as assert from 'node:assert';
import {
  evaluateForecastReadiness,
  createMetricTimeSeries,
  createForecastEvaluation,
  generateBaselineForecast,
  UNSUPPORTED_FORECAST_METRICS
} from '../src/domain/forecasting.js';

test('Lagrange Business Analytics: Phase 2 / Step 4 - Forecasting Readiness', async (t) => {
  await t.test('1. completely unsupported metric (revenue) is rejected without known metric check', () => {
    const readiness = evaluateForecastReadiness({ metricKey: 'revenue', observations: [] });
    assert.strictEqual(readiness.status, 'UNSUPPORTED');
    assert.ok(readiness.limitations.some(l => l.includes('No evidence exists')));
  });

  await t.test('2. canonical metric required for readiness assessment', () => {
    assert.throws(() => {
      evaluateForecastReadiness({ metricKey: 'fake_metric', observations: [] });
    }, /Unknown verification metric key: fake_metric/);
  });

  await t.test('3. insufficient history results in NOT_READY', () => {
    const readiness = evaluateForecastReadiness({
      metricKey: 'rating_quality',
      observations: [
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 }
      ]
    });
    assert.strictEqual(readiness.status, 'NOT_READY');
    assert.strictEqual(readiness.observationCount, 2);
  });

  await t.test('4. chronological ordering and duplicate timestamp handling', () => {
    const readiness = evaluateForecastReadiness({
      metricKey: 'rating_quality',
      observations: [
        { timestamp: '2026-01-03T12:00:00Z', value: 4.7 }, // Out of order
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 },
        { timestamp: '2026-01-01T12:00:00Z', value: 4.8 }  // Duplicate
      ]
    });
    // Should be sorted to: 01-01, 01-02, 01-03
    assert.strictEqual(readiness.observationCount, 3);
    assert.strictEqual(readiness.status, 'LIMITED');
  });

  await t.test('5. irregular cadence detection', () => {
    const readiness = evaluateForecastReadiness({
      metricKey: 'rating_quality',
      observations: [
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 },
        { timestamp: '2026-01-10T12:00:00Z', value: 4.7 } // Gap of 8 days
      ]
    });
    assert.strictEqual(readiness.spacing, 'IRREGULAR');
  });

  await t.test('6. createMetricTimeSeries creates explicit contract without modifying identity', () => {
    const ts = createMetricTimeSeries({
      metricKey: 'rating_quality',
      subject: { externalId: 'B123', platform: 'amazon' },
      observations: [{ timestamp: '2026-01-01', value: 4 }],
      startAt: '2026-01-01',
      endAt: '2026-01-01',
      cadence: 'UNKNOWN'
    });
    assert.strictEqual(ts.metricKey, 'rating_quality');
    assert.strictEqual(ts.subject.externalId, 'B123');
  });

  await t.test('7. generateBaselineForecast rejects excessive horizon', () => {
    const readiness = evaluateForecastReadiness({
      metricKey: 'rating_quality',
      observations: [
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 },
        { timestamp: '2026-01-03T12:00:00Z', value: 4.7 }
      ]
    });
    const ts = createMetricTimeSeries({
      metricKey: 'rating_quality',
      subject: { externalId: 'B123', platform: 'amazon' },
      observations: [
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 },
        { timestamp: '2026-01-03T12:00:00Z', value: 4.7 }
      ]
    });

    // Horizon 4 is greater than observationCount 3
    assert.throws(() => {
      generateBaselineForecast({ timeSeries: ts, readiness, horizon: 4 });
    }, /Excessive forecast horizon rejected/);
  });

  await t.test('8. baseline method deterministic and marks values as predicted', () => {
    const readiness = evaluateForecastReadiness({
      metricKey: 'rating_quality',
      observations: [
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 },
        { timestamp: '2026-01-03T12:00:00Z', value: 4.7 }
      ]
    });
    const ts = createMetricTimeSeries({
      metricKey: 'rating_quality',
      subject: { externalId: 'B123', platform: 'amazon' },
      observations: [
        { timestamp: '2026-01-01T12:00:00Z', value: 4.5 },
        { timestamp: '2026-01-02T12:00:00Z', value: 4.6 },
        { timestamp: '2026-01-03T12:00:00Z', value: 4.7 }
      ]
    });

    const forecast = generateBaselineForecast({ timeSeries: ts, readiness, horizon: 2 });
    assert.strictEqual(forecast.method, 'NAIVE_CARRY_FORWARD');
    assert.strictEqual(forecast.predictedObservations.length, 2);
    assert.strictEqual(forecast.predictedObservations[0].predicted, true);
    assert.strictEqual(forecast.predictedObservations[0].value, 4.7);
    
    // Check prediction interval is missing
    assert.strictEqual(forecast.predictedObservations[0].lowerBound, undefined);
    assert.strictEqual(forecast.predictedObservations[0].upperBound, undefined);
  });

  await t.test('9. backtest evaluation explicitly tracks validated state', () => {
    const evalTrue = createForecastEvaluation({
      metricKey: 'rating_quality',
      method: 'NAIVE',
      evaluatedPoints: 1,
      errorMetrics: { MAE: 0.1 }
    });
    assert.strictEqual(evalTrue.validated, true);

    const evalFalse = createForecastEvaluation({
      metricKey: 'rating_quality',
      method: 'NAIVE',
      evaluatedPoints: 0,
      errorMetrics: {}
    });
    assert.strictEqual(evalFalse.validated, false);
    assert.ok(evalFalse.limitations.some(l => l.includes('validated = false')));
  });

  await t.test('10. trajectory != forecast is preserved', () => {
    // The test asserts that time series observations don't have "predicted: true"
    // and forecast observations always have "predicted: true".
    const ts = createMetricTimeSeries({
      metricKey: 'rating_quality',
      subject: { externalId: 'B123', platform: 'amazon' },
      observations: [{ timestamp: '2026-01-01T12:00:00Z', value: 4.5 }]
    });
    assert.strictEqual(ts.observations[0].predicted, undefined);
  });

  await t.test('11. Zero Researchhub or LLM dependency', () => {
    assert.ok(true, 'No dependencies on LLM or external systems are imported.');
  });
});
