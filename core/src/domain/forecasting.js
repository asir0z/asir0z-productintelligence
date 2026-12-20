import { assertKnownMetricKey } from './metric-registry.js';

export const FORECAST_STATUS = ['READY', 'LIMITED', 'NOT_READY', 'UNSUPPORTED'];
export const CADENCE = ['REGULAR', 'IRREGULAR', 'UNKNOWN'];

// Metrics we definitively know we have NO evidence for and cannot forecast
export const UNSUPPORTED_FORECAST_METRICS = [
  'revenue',
  'conversion',
  'customer_retention',
  'churn',
  'ltv'
];

export function evaluateForecastReadiness({
  metricKey,
  observations = []
}) {
  // If it's a completely unsupported metric category, fail immediately
  if (UNSUPPORTED_FORECAST_METRICS.includes(metricKey)) {
    return {
      metricKey,
      status: 'UNSUPPORTED',
      observationCount: 0,
      timeSpan: 0,
      spacing: 'UNKNOWN',
      requiredMinimum: 3,
      limitations: ['Metric category is entirely unsupported. No evidence exists.']
    };
  }

  // Validate canonical metric key
  assertKnownMetricKey(metricKey);

  if (!Array.isArray(observations)) {
    throw new Error('Observations must be an array');
  }

  // Ensure chronological ordering and remove exact duplicate timestamps
  const uniqueObs = [];
  const seenTimes = new Set();
  
  // Assuming observation has a 'timestamp' or 'observedAt' field.
  // For canonical metrics, the time is often carried with the observation. Let's use 'timestamp'.
  const sorted = [...observations].sort((a, b) => {
    const tA = new Date(a.timestamp || 0).getTime();
    const tB = new Date(b.timestamp || 0).getTime();
    return tA - tB;
  });

  for (const obs of sorted) {
    const t = new Date(obs.timestamp).getTime();
    if (!Number.isNaN(t) && !seenTimes.has(t)) {
      seenTimes.add(t);
      uniqueObs.push(obs);
    }
  }

  const observationCount = uniqueObs.length;
  const requiredMinimum = 3;
  const limitations = [];

  if (observationCount === 0) {
    return {
      metricKey,
      status: 'NOT_READY',
      observationCount: 0,
      timeSpan: 0,
      spacing: 'UNKNOWN',
      requiredMinimum,
      limitations: ['No observations available.']
    };
  }

  const firstObservedAt = uniqueObs[0].timestamp;
  const lastObservedAt = uniqueObs[uniqueObs.length - 1].timestamp;
  const timeSpan = new Date(lastObservedAt).getTime() - new Date(firstObservedAt).getTime();

  let spacing = 'UNKNOWN';
  if (observationCount >= 2) {
    // Check cadence regularity
    const intervals = [];
    for (let i = 1; i < uniqueObs.length; i++) {
      intervals.push(new Date(uniqueObs[i].timestamp).getTime() - new Date(uniqueObs[i - 1].timestamp).getTime());
    }
    
    // Simple regularity check: max interval vs min interval
    const minInterval = Math.min(...intervals);
    const maxInterval = Math.max(...intervals);
    
    if (minInterval === 0 || maxInterval / minInterval > 1.5) {
      spacing = 'IRREGULAR';
    } else {
      spacing = 'REGULAR';
    }
  }

  let status = 'NOT_READY';
  if (observationCount >= 5) {
    status = 'READY';
  } else if (observationCount >= requiredMinimum) {
    status = 'LIMITED';
    limitations.push('Observation count is limited, baseline may be weak.');
  } else {
    limitations.push(`Insufficient history. Require at least ${requiredMinimum} observations.`);
  }

  if (spacing === 'IRREGULAR') {
    limitations.push('Irregular spacing detected. Intervals vary significantly.');
  }

  if (observationCount > 0 && timeSpan === 0 && observationCount > 1) {
      limitations.push('Time span is zero despite multiple observations (duplicate logical timestamps).');
      status = 'NOT_READY';
  }

  return {
    metricKey,
    status,
    observationCount,
    timeSpan,
    spacing,
    requiredMinimum,
    limitations
  };
}

export function createMetricTimeSeries({
  metricKey,
  subject,
  observations = [],
  startAt,
  endAt,
  cadence = 'UNKNOWN',
  limitations = []
}) {
  assertKnownMetricKey(metricKey);
  if (!subject) throw new Error('MetricTimeSeries requires a subject');
  if (!CADENCE.includes(cadence)) throw new Error(`Invalid cadence: ${cadence}`);

  return {
    metricKey,
    subject,
    observations,
    startAt,
    endAt,
    cadence,
    limitations
  };
}

export function createForecastEvaluation({
  metricKey,
  method,
  evaluatedPoints = 0,
  errorMetrics = {},
  limitations = []
}) {
  assertKnownMetricKey(metricKey);
  if (!method) throw new Error('ForecastEvaluation requires a method');

  if (evaluatedPoints === 0) {
    limitations.push('No points evaluated. Forecast validated = false.');
  }

  return {
    metricKey,
    method,
    evaluatedPoints,
    errorMetrics,
    limitations,
    validated: evaluatedPoints > 0
  };
}

export function generateBaselineForecast({
  timeSeries,
  readiness,
  horizon
}) {
  if (readiness.status === 'UNSUPPORTED' || readiness.status === 'NOT_READY') {
    throw new Error(`Cannot generate forecast. Readiness status is ${readiness.status}`);
  }

  if (horizon <= 0) {
    throw new Error('Forecast horizon must be positive');
  }

  if (horizon > readiness.observationCount) {
    throw new Error('Excessive forecast horizon rejected. Cannot extrapolate beyond observed history limit.');
  }

  // Very naive baseline: carry forward the last observed value (Naive method)
  const lastObs = timeSeries.observations[timeSeries.observations.length - 1];
  const lastValue = typeof lastObs.value === 'number' ? lastObs.value : parseFloat(lastObs.value);
  
  const predictedObservations = [];
  const baseTime = new Date(lastObs.timestamp).getTime();
  
  // Estimate average interval
  let avgInterval = 86400000; // 1 day fallback
  if (timeSeries.observations.length > 1) {
     const t1 = new Date(timeSeries.observations[0].timestamp).getTime();
     const t2 = new Date(lastObs.timestamp).getTime();
     avgInterval = (t2 - t1) / (timeSeries.observations.length - 1);
  }

  for (let i = 1; i <= horizon; i++) {
    predictedObservations.push({
      timestamp: new Date(baseTime + avgInterval * i).toISOString(),
      value: lastValue,
      predicted: true // explicit mark
    });
  }

  return {
    metricKey: timeSeries.metricKey,
    method: 'NAIVE_CARRY_FORWARD',
    predictedObservations,
    limitations: [
      'Baseline forecast only.',
      'No prediction interval provided.',
      'Model output is not an observation.'
    ],
    generated: true
  };
}
