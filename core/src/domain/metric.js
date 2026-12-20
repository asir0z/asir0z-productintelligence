import { nowIso } from './ids.js';

// A Metric is one deterministic, named, typed measurement derived from
// Evidence — never from AI text. AVAILABLE metrics carry a value; UNAVAILABLE
// metrics carry a reason instead of a guessed value (see
// src/analysis/deterministic-analyzer.js — "unavailable, not guessed").
export const METRIC_STATES = ['AVAILABLE', 'UNAVAILABLE'];

export function createMetric({
  key,
  label,
  state,
  value = null,
  unit = null,
  confidence = null,
  method = null,
  reason = null,
  evidenceIds = [],
  computedAt = nowIso(),
}) {
  if (typeof key !== 'string' || key === '') {
    throw new Error('createMetric requires a non-empty key');
  }
  if (!METRIC_STATES.includes(state)) {
    throw new Error(`createMetric: invalid state "${state}" for key "${key}"`);
  }
  if (state === 'AVAILABLE' && value === null) {
    throw new Error(`createMetric: state AVAILABLE requires a value for key "${key}"`);
  }
  if (state === 'UNAVAILABLE' && !reason) {
    throw new Error(`createMetric: state UNAVAILABLE requires a reason for key "${key}"`);
  }
  return {
    key,
    label: label ?? key,
    state,
    value: state === 'AVAILABLE' ? value : null,
    unit,
    confidence,
    method,
    reason: state === 'UNAVAILABLE' ? reason : null,
    evidenceIds,
    computedAt,
  };
}
