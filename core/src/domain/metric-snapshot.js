import { getAllMetricDefinitions } from './metric-registry.js';

export function buildMetricSnapshot({ identity, metrics = [] }) {
  const definitions = getAllMetricDefinitions();
  const definedKeys = new Set(definitions.map(d => d.key));
  
  const observations = metrics.filter(m => m.state === 'AVAILABLE' && definedKeys.has(m.key));
  const availableKeys = new Set(observations.map(m => m.key));
  
  const unavailableMetricKeys = definitions
    .filter(d => !availableKeys.has(d.key))
    .map(d => d.key);

  return {
    subject: {
      platform: identity?.platform || 'UNKNOWN',
      externalId: identity?.externalId || 'UNKNOWN'
    },
    observations,
    unavailableMetricKeys
  };
}
