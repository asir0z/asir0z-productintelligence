import { nowIso } from './ids.js';

// A MetricChange is one deterministic comparison of the SAME metric key between
// two persisted analyses of the same listing. Like Metric, it never guesses:
// a numeric change is only emitted when both analyses had that metric
// AVAILABLE with a comparable scalar; appearance/disappearance of a metric is
// reported as a `transition` instead of a fabricated delta.
export const CHANGE_DIRECTIONS = ['up', 'down', 'flat'];
export const CHANGE_TRANSITIONS = ['became_available', 'became_unavailable', 'incomparable'];

export function createMetricChange({
  key,
  label,
  unit = null,
  previousValue = null,
  currentValue = null,
  previousAt = null,
  currentAt = null,
  previousUnit = null,
  currentUnit = null,
  previousEvidenceIds = [],
  currentEvidenceIds = [],
  delta = null,
  pctChange = null,
  direction = null,
  favorable = null, // true | false | null (null when direction is flat or the key has no preferred direction)
  material = false,
  transition = null,
  reason = null,
  computedAt = nowIso(),
}) {
  if (typeof key !== 'string' || key === '') {
    throw new Error('createMetricChange requires a non-empty key');
  }
  if (direction !== null && !CHANGE_DIRECTIONS.includes(direction)) {
    throw new Error(`createMetricChange: invalid direction "${direction}" for key "${key}"`);
  }
  if (transition !== null && !CHANGE_TRANSITIONS.includes(transition)) {
    throw new Error(`createMetricChange: invalid transition "${transition}" for key "${key}"`);
  }
  if (transition === null && direction === null) {
    throw new Error(`createMetricChange: "${key}" needs either a direction or a transition`);
  }
  return {
    key,
    label: label ?? key,
    unit,
    previous: { value: previousValue, at: previousAt, unit: previousUnit, evidenceIds: [...new Set(previousEvidenceIds)] },
    current: { value: currentValue, at: currentAt, unit: currentUnit, evidenceIds: [...new Set(currentEvidenceIds)] },
    delta,
    pctChange,
    direction,
    favorable,
    material,
    transition,
    reason,
    computedAt,
  };
}
