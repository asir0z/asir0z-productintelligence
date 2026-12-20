// Generic marketplace connector contract. No marketplace-specific assumptions
// live here — a connector implementation (e.g. Amazon) fulfils this shape.
//
// A connector is a plain object with:
//
//   identify(input)          -> parses/validates raw user input (ASIN, URL, ...)
//                                into a stable identity. No network calls.
//   capabilities()           -> { [capabilityKey]: 'SUPPORTED'|'PARTIAL'|'UNSUPPORTED'|'UNKNOWN' }
//   acquire(input, options)  -> { identity, rawPayload } — delegates the actual
//                                fetch to an injected `source` so acquisition
//                                is swappable (fixture-backed in tests, a real
//                                provider later) without changing the contract.
//   normalize(rawPayload, identity) -> { listing, snapshot, evidence[], reviews[] }
//                                matching PKG-01 persistence shapes.
//
// This file intentionally defines no classes/interfaces beyond a couple of
// shared constants — plain objects + JSDoc match the style established in
// PKG-01's repository.js.

export const CAPABILITY_LEVELS = ['SUPPORTED', 'PARTIAL', 'UNSUPPORTED', 'UNKNOWN'];

export function assertValidCapabilityMatrix(capabilities) {
  for (const [key, level] of Object.entries(capabilities)) {
    if (!CAPABILITY_LEVELS.includes(level)) {
      throw new Error(`Invalid capability level "${level}" for "${key}"`);
    }
  }
  return capabilities;
}
