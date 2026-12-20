// Deterministic, dependency-free PRNG for the synthetic validation harness.
// mulberry32 — same seed always yields the same stream, so every dataset in
// this harness regenerates bit-for-bit. Never used for anything outside the
// test harness.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A tiny string hash so a scenario name can seed its own independent stream
// (FNV-1a, 32-bit).
export function hashSeed(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function makeRng(seed, salt = '') {
  return mulberry32((seed >>> 0) ^ hashSeed(String(salt)));
}

// Integer in [min, max] inclusive.
export function randInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}
