import { readFileSync } from 'node:fs';

// Offline acquisition source for tests/dev — returns a canned raw payload
// instead of calling any live provider. Same shape a real source must
// implement: fetch(identity, options) -> { rawPayload, provenance }.
export function createFixtureAmazonSource(fixturePath) {
  const raw = JSON.parse(readFileSync(fixturePath, 'utf8'));
  return {
    async fetch(_identity, _options = {}) {
      // A demo fetch constructs a new synthetic observation at this time.
      // This timestamp is sample data, never a real marketplace observation.
      return { rawPayload: raw, provenance: { sourceReference: `fixture:${fixturePath}`, sourceObservedAt: new Date().toISOString() } };
    },
  };
}
