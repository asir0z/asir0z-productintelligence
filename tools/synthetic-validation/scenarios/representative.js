// TIER B — REPRESENTATIVE DATASET
//
// A parametric synthetic workload: ~120 products, five marketplace identities
// (synthetic tag only — see the capability matrix; the connector is Amazon),
// five time points, deterministic per-product RNG. Every product still gets a
// machine-readable ground truth, reusing scenarios/golden.js#deriveExpectations
// so Tier A and Tier B judge Lagrange by the identical rule set.

import { makeRng, randInt } from '../lib/rng.js';
import { deriveExpectations } from './golden.js';

export const SEED = 20260905;
export const TIER = 'B';

export const MARKETPLACE_TAGS = ['amazon', 'trendyol', 'hepsiburada', 'shopier', 'etsy'];

const SHAPES = [
  'flat',
  'monotonic_up',
  'monotonic_down',
  'up_then_down',
  'down_then_recover',
  'oscillating',
  'shock_up',
  'shock_down',
  'gradual_drift_up',
  'volume_growth',
  'price_up',
  'price_down',
  'sparse',
  'polarizing',
];

// A 5-point path of "quality levels" q in [0,1]; higher q -> more 5-star mass.
function qualityPath(shape, rng) {
  const base = 0.35 + rng() * 0.4; // 0.35..0.75
  const amp = 0.12 + rng() * 0.18;
  const j = () => (rng() - 0.5) * 0.03; // tiny per-point noise
  switch (shape) {
    case 'flat':
      return Array.from({ length: 5 }, () => clamp01(base + j()));
    case 'monotonic_up':
      return [0, 1, 2, 3, 4].map((i) => clamp01(base - amp + (i / 4) * (2 * amp) + j()));
    case 'monotonic_down':
      return [0, 1, 2, 3, 4].map((i) => clamp01(base + amp - (i / 4) * (2 * amp) + j()));
    case 'gradual_drift_up':
      return [0, 1, 2, 3, 4].map((i) => clamp01(base - amp / 2 + (i / 4) * amp + j()));
    case 'up_then_down':
      return [0, 1, 2, 1, 0].map((k) => clamp01(base - amp + (k / 2) * (2 * amp) + j()));
    case 'down_then_recover':
      return [2, 1, 0, 1, 2].map((k) => clamp01(base - amp + (k / 2) * (2 * amp) + j()));
    case 'oscillating':
      return [0, 1, 0, 1, 0].map((k) => clamp01(base + (k ? amp : -amp) + j()));
    case 'shock_up':
      return [base, base, base, base + 2 * amp, base + 2 * amp].map((v) => clamp01(v + j()));
    case 'shock_down':
      return [base, base, base, base - 2 * amp, base - 2 * amp].map((v) => clamp01(v + j()));
    case 'polarizing':
      // handled specially in probsFor; quality stays ~flat
      return Array.from({ length: 5 }, () => clamp01(base + j()));
    case 'volume_growth':
    case 'price_up':
    case 'price_down':
    case 'sparse':
      return Array.from({ length: 5 }, () => clamp01(base + j()));
    default:
      return Array.from({ length: 5 }, () => base);
  }
}

function clamp01(x) {
  return Math.max(0.02, Math.min(0.98, x));
}

// quality level q -> a 5-bucket probability vector.
function probsForQuality(q) {
  // interpolate between a "poor" and an "excellent" shape
  const poor = [0.4, 0.25, 0.15, 0.12, 0.08];
  const good = [0.02, 0.03, 0.05, 0.2, 0.7];
  return poor.map((p, i) => {
    const v = p + (good[i] - p) * q;
    return Math.max(0.005, v);
  });
}

function polarizingProbs(step) {
  // t0..t4 : middle empties, 1★ and 5★ grow
  const one = 0.1 + step * 0.06;
  const five = 0.2 + step * 0.06;
  const mid = Math.max(0.02, 0.7 - step * 0.12);
  return [one, mid * 0.35, mid * 0.3, mid * 0.35, five];
}

function normalizeProbs(p) {
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / s);
}

function countsFromProbs(probs, total) {
  const norm = normalizeProbs(probs);
  const raw = norm.map((x) => Math.round(x * total));
  const drift = total - raw.reduce((a, b) => a + b, 0);
  const maxIdx = raw.indexOf(Math.max(...raw));
  raw[maxIdx] += drift;
  return raw.map((x) => Math.max(0, x));
}

export function buildRepresentative(count = 120) {
  const products = [];
  for (let i = 0; i < count; i += 1) {
    const shape = SHAPES[i % SHAPES.length];
    const marketplaceTag = MARKETPLACE_TAGS[i % MARKETPLACE_TAGS.length];
    const rng = makeRng(SEED, `repB:${i}:${shape}:${marketplaceTag}`);
    const asin = `B0REP${String(i).padStart(5, '0')}`.slice(0, 10);

    const qPath = qualityPath(shape, rng);
    const baseTotal = randInt(rng, 120, 900);
    const volPath =
      shape === 'volume_growth'
        ? [0.08, 0.22, 0.5, 0.75, 1].map((f) => Math.max(30, Math.round(baseTotal * f)))
        : Array.from({ length: 5 }, () => baseTotal + randInt(rng, -8, 8));

    const basePrice = randInt(rng, 8, 120);
    const listPrice = Math.round(basePrice * (1.05 + rng() * 0.3));
    let pricePath;
    if (shape === 'price_up') pricePath = [0, 1, 2, 3, 4].map((k) => Math.round(basePrice * (1 + k * 0.06)));
    else if (shape === 'price_down') pricePath = [0, 1, 2, 3, 4].map((k) => Math.round(basePrice * (1 - k * 0.06)));
    else pricePath = Array.from({ length: 5 }, () => basePrice + randInt(rng, -1, 1));

    const sparse = shape === 'sparse';
    const points = [0, 1, 2, 3, 4].map((t) => {
      const probs = shape === 'polarizing' ? polarizingProbs(t) : probsForQuality(qPath[t]);
      const counts = countsFromProbs(probs, Math.max(20, volPath[t]));
      const pt = { counts, price: pricePath[t], listPrice, currency: 'USD' };
      if (sparse) {
        // Low-completeness but internally CONSISTENT: no brand/features/
        // category/seller/list-price on any capture (drives data_completeness
        // low and the sparse_data finding), while price/rating/distribution/
        // reviews stay present every capture so the trajectory is fully
        // assessable. Mid-series availability GAPS are covered precisely at
        // Tier A (scenarios L/M/N/Q/R) and in the invariant suite.
        pt.omit = ['brand', 'features', 'category', 'seller', 'listPrice'];
      }
      return pt;
    });

    const scenario = { key: asin, asin, title: `Representative ${shape} #${i}`, brand: `RepBrand${i % 11}`, marketplaceTag, shape, points };
    scenario.expect = deriveExpectations(scenario);
    products.push(scenario);
  }
  return products;
}
