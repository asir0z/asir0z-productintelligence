// TIER A — GOLDEN MICRO DATASET
//
// Small enough to reason about by hand. Every product is a deliberately
// constructed 5-point (or 1-point) time series. Ground-truth expectations are
// derived HERE, by construction, from the synthetic customer counts — never
// from Lagrange's output. `deriveExpectations()` applies the same public
// materiality gates Core documents (rating_quality >=0.1 star,
// customer_satisfaction >=0.05 share, review_volume >=10%, satisfaction
// drivers >=0.02 per bucket) so the expected direction/tier/trend/health is a
// pure function of the design.

import {
  aggregatesFromCounts,
  expectedSatisfaction,
  expectedRatingTier,
  expectedVolumeTier,
  expectedTrend,
  gatedDirection,
  round2,
} from '../lib/distribution.js';

export const SEED = 20260905;
export const TIER = 'A';

// probability vector [p1..p5] * total -> integer counts (drift folded into the
// largest bucket so the sum is exact).
function countsFromProbs(probs, total) {
  const raw = probs.map((p) => Math.round(p * total));
  const drift = total - raw.reduce((s, x) => s + x, 0);
  const maxIdx = raw.indexOf(Math.max(...raw));
  raw[maxIdx] += drift;
  return raw.map((x) => Math.max(0, x));
}

// Shorthands for common star-mix shapes.
const MIX = {
  strong: [0.02, 0.03, 0.05, 0.2, 0.7], //  ~4.5
  solidHigh: [0.03, 0.04, 0.06, 0.24, 0.63], // ~4.4
  solid: [0.05, 0.06, 0.09, 0.3, 0.5], // ~4.14
  mixed: [0.1, 0.12, 0.18, 0.3, 0.3], // ~3.58
  weak: [0.2, 0.2, 0.2, 0.2, 0.2], // 3.0
  poor: [0.35, 0.25, 0.15, 0.15, 0.1], // ~2.4
};

function series(points) {
  // points: [{ counts, price, listPrice, currency, omit, ratingOverride, ... }]
  return points;
}

// ---------------------------------------------------------------------------
// Raw scenario definitions. `points[i]` becomes capture t(i+1).
// ---------------------------------------------------------------------------
const RAW = [
  {
    key: 'A-stable',
    title: 'Golden A — Completely stable product',
    asin: 'B0GOLDEN01',
    brand: 'SynthCo',
    marketplaceTag: 'amazon',
    note: 'Nothing meaningful changes across five observations.',
    points: series(
      Array.from({ length: 5 }, () => ({
        counts: countsFromProbs(MIX.solidHigh, 500),
        price: 34.9,
        listPrice: 39.9,
      })),
    ),
  },
  {
    key: 'B-price-increase',
    title: 'Golden B — Price increase, everything else stable',
    asin: 'B0GOLDEN02',
    brand: 'SynthCo',
    note: 'Only price rises; rating/reviews/distribution held constant.',
    points: series(
      [30, 32, 34, 37, 41].map((price) => ({
        counts: countsFromProbs(MIX.solidHigh, 500),
        price,
        listPrice: 45,
      })),
    ),
  },
  {
    key: 'C-price-decrease',
    title: 'Golden C — Price decrease, everything else stable',
    asin: 'B0GOLDEN03',
    brand: 'SynthCo',
    note: 'Only price falls; other factors constant.',
    points: series(
      [42, 40, 37, 34, 30].map((price) => ({
        counts: countsFromProbs(MIX.solidHigh, 500),
        price,
        listPrice: 45,
      })),
    ),
  },
  {
    key: 'D-rating-improvement',
    title: 'Golden D — Rating improvement 3.8 → 4.6',
    asin: 'B0GOLDEN04',
    brand: 'SynthCo',
    note: 'Monotonic rating rise driven by growing 5-star share.',
    points: series(
      [
        [0.08, 0.1, 0.18, 0.3, 0.34], // ~3.7
        [0.06, 0.09, 0.15, 0.3, 0.4], // ~3.9
        [0.05, 0.07, 0.12, 0.29, 0.47], // ~4.06
        [0.03, 0.05, 0.09, 0.26, 0.57], // ~4.29
        [0.02, 0.03, 0.06, 0.22, 0.67], // ~4.49
      ].map((probs) => ({ counts: countsFromProbs(probs, 600), price: 25, listPrice: 30 })),
    ),
  },
  {
    key: 'E-rating-deterioration',
    title: 'Golden E — Rating deterioration 4.6 → 3.8',
    asin: 'B0GOLDEN05',
    brand: 'SynthCo',
    note: 'Reverse of D: 5-star share collapses, low-star share grows.',
    points: series(
      [
        [0.02, 0.03, 0.06, 0.22, 0.67],
        [0.03, 0.05, 0.09, 0.26, 0.57],
        [0.05, 0.07, 0.12, 0.29, 0.47],
        [0.06, 0.09, 0.15, 0.3, 0.4],
        [0.08, 0.1, 0.18, 0.3, 0.34],
      ].map((probs) => ({ counts: countsFromProbs(probs, 600), price: 25, listPrice: 30 })),
    ),
  },
  {
    key: 'F-review-volume-growth',
    title: 'Golden F — Review volume growth, rating steady',
    asin: 'B0GOLDEN06',
    brand: 'SynthCo',
    note: 'Same star mix, population grows 60 → 900.',
    points: series(
      [60, 150, 360, 620, 900].map((total) => ({
        counts: countsFromProbs(MIX.solidHigh, total),
        price: 19.99,
        listPrice: 24.99,
      })),
    ),
  },
  {
    key: 'G-hidden-distribution-decay',
    title: 'Golden G — Aggregate satisfaction flat, distribution eroding underneath',
    asin: 'B0GOLDEN07',
    brand: 'SynthCo',
    note: 'customer_satisfaction (4-5 star split) stays ~flat (0.88 → 0.87), yet the 5-star share collapses 68% → 42% while 4-star absorbs it — satisfactionDrivers must surface the hidden 5★→4★ shift.',
    points: series(
      [
        [0.03, 0.03, 0.06, 0.2, 0.68], // sat 0.88
        [0.03, 0.04, 0.06, 0.25, 0.62], // sat 0.87
        [0.04, 0.05, 0.05, 0.34, 0.52], // sat 0.86
        [0.04, 0.06, 0.05, 0.4, 0.45], // sat 0.85
        [0.04, 0.04, 0.05, 0.45, 0.42], // sat 0.87
      ].map((probs) => ({ counts: countsFromProbs(probs, 800), price: 50, listPrice: 50 })),
    ),
  },
  {
    key: 'H-aggregate-up-one-bucket-down',
    title: 'Golden H — Aggregate improves while the 2-star bucket deteriorates',
    asin: 'B0GOLDEN08',
    brand: 'SynthCo',
    note: 'Overall 4-5 star share rises, yet the 2-star share also grows (3-star shrinks).',
    points: series(
      [
        [0.04, 0.04, 0.22, 0.35, 0.35], // sat 0.70
        [0.04, 0.06, 0.18, 0.35, 0.37], // sat 0.72
        [0.04, 0.08, 0.14, 0.34, 0.4], // sat 0.74
        [0.04, 0.1, 0.1, 0.34, 0.42], // sat 0.76
        [0.04, 0.12, 0.06, 0.33, 0.45], // sat 0.78
      ].map((probs) => ({ counts: countsFromProbs(probs, 800), price: 12, listPrice: 12 })),
    ),
  },
  {
    key: 'I-polarization-increase',
    title: 'Golden I — Polarization increases, aggregate rating barely moves',
    asin: 'B0GOLDEN09',
    brand: 'SynthCo',
    note: 'Both 1-star and 5-star shares grow and the middle empties out. Aggregate rating stays ~3.2-3.4 (fluctuating). customer_satisfaction still rises because 4-5 share grows — a genuinely mixed signal the report must not flatten.',
    points: series(
      [
        [0.1, 0.15, 0.4, 0.15, 0.2], // ~3.2
        [0.15, 0.13, 0.3, 0.12, 0.3], // ~3.29
        [0.22, 0.1, 0.18, 0.1, 0.4], // ~3.36
        [0.3, 0.06, 0.08, 0.06, 0.5], // ~3.4
        [0.36, 0.04, 0.04, 0.04, 0.52], // ~3.32
      ].map((probs) => ({ counts: countsFromProbs(probs, 700), price: 15, listPrice: 15 })),
    ),
  },
  {
    key: 'J-recovery',
    title: 'Golden J — Bad period then recovery',
    asin: 'B0GOLDEN10',
    brand: 'SynthCo',
    note: 'Rating dips at t2-t3 then climbs back near the start.',
    points: series(
      [MIX.solidHigh, MIX.mixed, MIX.mixed, MIX.solid, MIX.solidHigh].map((probs) => ({
        counts: countsFromProbs(probs, 600),
        price: 40,
        listPrice: 44,
      })),
    ),
  },
  {
    key: 'K-fluctuation',
    title: 'Golden K — Fluctuation, ends near where it started',
    asin: 'B0GOLDEN11',
    brand: 'SynthCo',
    note: 'Rating up, down, up, down — net near zero. Exercises the fluctuating trend.',
    points: series(
      [MIX.solid, MIX.solidHigh, MIX.solid, MIX.solidHigh, MIX.solid].map((probs) => ({
        counts: countsFromProbs(probs, 600),
        price: 22,
        listPrice: 26,
      })),
    ),
  },
  {
    key: 'L-sparse-evidence',
    title: 'Golden L — Sparse evidence (deliberately minimal payloads)',
    asin: 'B0GOLDEN12',
    brand: null,
    note: 'Only title + ASIN. Price, rating, distribution, reviews, features, category all absent.',
    points: series(
      Array.from({ length: 5 }, () => ({
        omit: ['price', 'listPrice', 'rating', 'distribution', 'reviewCount', 'brand', 'features', 'category', 'availability', 'seller'],
      })),
    ),
  },
  {
    key: 'M-missing-price',
    title: 'Golden M — Missing price, rating & reviews present',
    asin: 'B0GOLDEN13',
    brand: 'SynthCo',
    note: 'price absent entirely; rating trajectory still fully assessable.',
    points: series(
      [MIX.solid, MIX.solid, MIX.solidHigh, MIX.solidHigh, MIX.strong].map((probs) => ({
        counts: countsFromProbs(probs, 500),
        omit: ['price', 'listPrice'],
      })),
    ),
  },
  {
    key: 'N-missing-rating',
    title: 'Golden N — Missing rating, price present',
    asin: 'B0GOLDEN14',
    brand: 'SynthCo',
    note: 'stars = "N/A" and no distribution; price series still moves.',
    points: series(
      [30, 29, 28, 27, 25].map((price) => ({
        ratingOverride: 'N/A',
        omit: ['distribution', 'reviewCount'],
        price,
        listPrice: 32,
      })),
    ),
  },
  {
    key: 'O-first-observation-only',
    title: 'Golden O — First observation only (no history)',
    asin: 'B0GOLDEN15',
    brand: 'SynthCo',
    note: 'A single capture: changeSince / history / trajectory / drivers must all be null.',
    points: series([{ counts: countsFromProbs(MIX.solidHigh, 400), price: 18, listPrice: 20 }]),
  },
  {
    key: 'Q-midseries-gap',
    title: 'Golden Q — Missing observation in the middle of a rising series',
    asin: 'B0GOLDEN17',
    brand: 'SynthCo',
    note: 'Rating rises 4.0 → 4.6, but t3 arrives with no rating / distribution / review count. Core must skip t3 (UNAVAILABLE, reason given), keep the trend from the 4 real points, and record an availability transition.',
    points: series(
      [
        { probs: [0.04, 0.05, 0.1, 0.31, 0.5], gap: false }, // ~4.18 -> displayed 4.2? tune below
        { probs: [0.03, 0.04, 0.08, 0.3, 0.55], gap: false },
        { probs: null, gap: true },
        { probs: [0.02, 0.03, 0.06, 0.25, 0.64], gap: false },
        { probs: [0.02, 0.02, 0.04, 0.2, 0.72], gap: false },
      ].map(({ probs, gap }) =>
        gap
          ? { omit: ['rating', 'distribution', 'reviewCount'], price: 20, listPrice: 24 }
          : { counts: countsFromProbs(probs, 600), price: 20, listPrice: 24 },
      ),
    ),
  },
  {
    key: 'R-temporary-disappearance',
    title: 'Golden R — Price temporarily disappears then returns',
    asin: 'B0GOLDEN18',
    brand: 'SynthCo',
    note: 'Price present t1-t3, absent t4, present again t5 (rating steady). Exercises price_observation availability transitions and history-analyzer became_available / became_unavailable.',
    points: series(
      [
        { counts: countsFromProbs(MIX.solidHigh, 500), price: 30, listPrice: 34 },
        { counts: countsFromProbs(MIX.solidHigh, 500), price: 30, listPrice: 34 },
        { counts: countsFromProbs(MIX.solidHigh, 500), price: 30, listPrice: 34 },
        { counts: countsFromProbs(MIX.solidHigh, 500), omit: ['price', 'listPrice'] },
        { counts: countsFromProbs(MIX.solidHigh, 500), price: 30, listPrice: 34 },
      ],
    ),
  },
  {
    key: 'P-contradictory-signals',
    title: 'Golden P — Contradictory signals preserved, not collapsed',
    asin: 'B0GOLDEN16',
    brand: 'SynthCo',
    note: 'Aggregate rating rises while the 1-star share ALSO rises; price falls while satisfaction falls.',
    points: series(
      [
        { probs: [0.05, 0.2, 0.3, 0.25, 0.2], price: 30 }, // ~3.35
        { probs: [0.07, 0.16, 0.25, 0.27, 0.25], price: 28 }, // ~3.45
        { probs: [0.09, 0.12, 0.2, 0.28, 0.31], price: 25 }, // ~3.6
        { probs: [0.11, 0.09, 0.15, 0.29, 0.36], price: 22 }, // ~3.7
        { probs: [0.13, 0.06, 0.11, 0.3, 0.4], price: 20 }, // ~3.85
      ].map(({ probs, price }) => ({ counts: countsFromProbs(probs, 700), price, listPrice: 35 })),
    ),
  },
];

// ---------------------------------------------------------------------------
// Ground-truth derivation — pure function of the design above.
// ---------------------------------------------------------------------------
const RATING_GATE = 0.1;
const SAT_GATE = 0.05;
const VOLUME_PCT_GATE = 10;
const BUCKET_GATE = 0.02;

function pctChange(first, last) {
  return first === 0 ? null : ((last - first) / Math.abs(first)) * 100;
}

function volumeDirection(first, last) {
  const pc = pctChange(first, last);
  if (pc === null || Math.abs(pc) < VOLUME_PCT_GATE) return 'flat';
  return pc > 0 ? 'up' : 'down';
}

function trajectoryHealth({ ratingDir, satDir, ratingTrend, satTrend, ratingAssessable, satAssessable }) {
  const usable = [];
  if (ratingAssessable) usable.push({ dir: ratingDir, trend: ratingTrend });
  if (satAssessable) usable.push({ dir: satDir, trend: satTrend });
  if (usable.length === 0) return 'insufficient_data';
  const ups = usable.filter((s) => s.dir === 'up').length;
  const downs = usable.filter((s) => s.dir === 'down').length;
  const fluctuating = usable.some((s) => s.trend === 'fluctuating');
  if (ups >= 1 && downs >= 1) return 'volatile';
  if (downs >= 1) return 'eroding';
  if (ups >= 1) return 'improving';
  if (fluctuating) return 'volatile';
  return 'stable';
}

function driversHeadline(aggrList, AV) {
  // first vs last observation that carries an AVAILABLE customer_satisfaction
  // (rating + distribution both present) — same selection satisfaction-drivers-v1 makes.
  const usable = aggrList.filter((a, i) => a && a.shares && (!AV || AV[i].satPresent));
  if (usable.length < 2) return null;
  const from = usable[0].shares;
  const to = usable[usable.length - 1].shares;
  const sign = { 1: -1, 2: -1, 3: 0, 4: 1, 5: 1 };
  const buckets = [1, 2, 3, 4, 5].map((star) => {
    const delta = round6(to[star] - from[star]);
    const material = Math.abs(delta) >= BUCKET_GATE;
    let effect = 'neutral';
    if (material && sign[star] !== 0) effect = (delta > 0 ? sign[star] : -sign[star]) > 0 ? 'favorable' : 'unfavorable';
    return { star, delta, material, effect };
  });
  const mat = buckets.filter((b) => b.material);
  if (!mat.length) return null;
  const head = [...mat].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.star - b.star)[0];
  return { star: head.star, direction: head.delta > 0 ? 'up' : 'down', effect: head.effect, materialCount: mat.length };
}

function round6(n) {
  return Math.round(n * 1_000_000) / 1_000_000;
}

// Per-capture availability of the metrics Core derives from a payload, given
// this point's `omit` list / ratingOverride. Mirrors amazon-normalizer.js +
// deterministic-analyzer.js availability rules (not the numeric analysis).
function pointAvailability(pt) {
  const o = new Set(pt.omit ?? []);
  const hasCounts = Array.isArray(pt.counts);
  const ratingNumeric = pt.ratingOverride === undefined ? hasCounts : typeof pt.ratingOverride === 'number';
  const ratingPresent = ratingNumeric && !o.has('rating') && pt.ratingOverride !== 'N/A';
  const distPresent = hasCounts && !o.has('distribution') && pt.distributionOverride === undefined;
  const reviewPresent = (hasCounts || pt.reviewCountOverride !== undefined) && !o.has('reviewCount');
  const pricePresent = typeof pt.price === 'number' && !o.has('price');
  return { ratingPresent, distPresent, reviewPresent, pricePresent, satPresent: ratingPresent && distPresent };
}

export function deriveExpectations(scenario) {
  const single = scenario.points.length === 1;
  const aggrList = scenario.points.map((pt) => (Array.isArray(pt.counts) ? aggregatesFromCounts(pt.counts) : null));
  const AV = scenario.points.map(pointAvailability);

  // per-point values, nulled where Core will not have the metric
  const ratingVals = aggrList.map((a, i) => (a && AV[i].ratingPresent ? a.stars : null));
  const satVals = aggrList.map((a, i) => (a && AV[i].satPresent ? expectedSatisfaction(a).satisfiedShare : null));
  const volVals = aggrList.map((a, i) => (a && AV[i].reviewPresent ? a.reviewsCount : null));
  const priceVals = scenario.points.map((pt, i) => (AV[i].pricePresent ? pt.price : null));

  const availOf = (arr) => arr.filter((v) => typeof v === 'number');
  const ratingAv = availOf(ratingVals);
  const satAv = availOf(satVals);
  const volAv = availOf(volVals);
  const priceAv = availOf(priceVals);

  const hasRating = ratingAv.length >= 1;
  const hasSat = satAv.length >= 1;
  const hasVolume = volAv.length >= 1;
  const hasPrice = priceAv.length >= 1;

  const first = (arr) => arr[0];
  const last = (arr) => arr[arr.length - 1];

  // whole-series gated direction as rating-trajectory reports it via
  // `assessed`: 'unavailable' with < 2 comparable observations, else gated.
  const dirOrUnavail = (av, gate, absT) =>
    av.length < 2 ? (av.length ? 'unavailable' : null) : gate(first(av), last(av), absT);
  const ratingDir = dirOrUnavail(ratingAv, gatedDirection, RATING_GATE);
  const satDir = dirOrUnavail(satAv, gatedDirection, SAT_GATE);
  const volDir = volAv.length < 2 ? (volAv.length ? 'flat' : null) : volumeDirection(first(volAv), last(volAv));
  const priceDir =
    priceAv.length < 2
      ? priceAv.length
        ? 'flat'
        : null
      : Math.abs(pctChange(first(priceAv), last(priceAv))) < 2
        ? 'flat'
        : last(priceAv) > first(priceAv)
          ? 'up'
          : 'down';

  const ratingTrend = ratingAv.length >= 2 ? expectedTrend(ratingAv) : 'insufficient_data';
  const satTrend = satAv.length >= 2 ? expectedTrend(satAv) : 'insufficient_data';
  const volumeTrend = volAv.length >= 2 ? expectedTrend(volAv) : 'insufficient_data';
  const priceTrend = priceAv.length >= 2 ? expectedTrend(priceAv) : 'insufficient_data';

  const ratingAssessable = ratingAv.length >= 2 && !single;
  const satAssessable = satAv.length >= 2 && !single;

  const health = single
    ? null
    : trajectoryHealth({ ratingDir, satDir, ratingTrend, satTrend, ratingAssessable, satAssessable });

  // first / last AVAILABLE aggregate (for tiers)
  const firstAvIdx = aggrList.findIndex((a, i) => a && AV[i].ratingPresent);
  const lastAvIdx = aggrList.map((a, i) => (a && AV[i].ratingPresent ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
  const firstAggr = firstAvIdx >= 0 ? aggrList[firstAvIdx] : null;
  const lastAggr = lastAvIdx >= 0 ? aggrList[lastAvIdx] : null;

  const lastAV = AV[AV.length - 1];

  // ---- last-step (t(n-1) -> t(n)) expectations, for changeSince (analysis-
  // diff, NO gate) and classified history (history-analyzer, gated) ----------
  let lastStep = null;
  if (!single) {
    const i = scenario.points.length - 1;
    const aPrev = aggrList[i - 1];
    const aCurr = aggrList[i];
    const pv = AV[i - 1];
    const cv = AV[i];
    const prevRating = aPrev && pv.ratingPresent ? aPrev.stars : null;
    const currRating = aCurr && cv.ratingPresent ? aCurr.stars : null;
    const prevSat = aPrev && pv.satPresent ? expectedSatisfaction(aPrev).satisfiedShare : null;
    const currSat = aCurr && cv.satPresent ? expectedSatisfaction(aCurr).satisfiedShare : null;
    const prevVol = aPrev && pv.reviewPresent ? aPrev.reviewsCount : null;
    const currVol = aCurr && cv.reviewPresent ? aCurr.reviewsCount : null;
    const prevPrice = pv.pricePresent ? scenario.points[i - 1].price : null;
    const currPrice = cv.pricePresent ? scenario.points[i].price : null;
    // a metric present in exactly one of the two endpoints => history-analyzer
    // emits a became_available / became_unavailable material transition.
    const transition =
      pv.ratingPresent !== cv.ratingPresent ||
      pv.satPresent !== cv.satPresent ||
      pv.pricePresent !== cv.pricePresent ||
      pv.reviewPresent !== cv.reviewPresent;

    const pctMove = (a, b) => (a === 0 || a === null || b === null ? null : ((b - a) / Math.abs(a)) * 100);
    const gate = (a, b, absT) => (a === null || b === null ? null : gatedDirection(a, b, absT));
    const gatePct = (a, b, pctT) => {
      const pc = pctMove(a, b);
      if (pc === null || Math.abs(pc) < pctT) return a === null || b === null ? null : 'flat';
      return pc > 0 ? 'up' : 'down';
    };

    const ratingDir2 = gate(prevRating, currRating, RATING_GATE);
    const satDir2 = gate(prevSat, currSat, SAT_GATE);
    const volDir2 = gatePct(prevVol, currVol, VOLUME_PCT_GATE);
    const priceDir2 = gatePct(prevPrice, currPrice, 2);

    const favorable = [];
    const unfavorable = [];
    const tag = (key, dir, favUp) => {
      if (dir === 'up') (favUp ? favorable : unfavorable).push(key);
      else if (dir === 'down') (favUp ? unfavorable : favorable).push(key);
    };
    tag('rating_quality', ratingDir2, true);
    tag('customer_satisfaction', satDir2, true);
    tag('review_volume', volDir2, true);
    tag('price_observation', priceDir2, false);

    const anyRawNumericDiff =
      transition || // a metric appearing/disappearing is itself a changeSince entry
      (prevRating !== currRating && prevRating !== null) ||
      (prevSat !== currSat && prevSat !== null) ||
      (prevVol !== currVol && prevVol !== null) ||
      (prevPrice !== currPrice && prevPrice !== null);

    // Byte-identical last two captures => genuinely nothing can move, so
    // classified materialChangeCount MUST be 0. Otherwise other deterministic
    // metrics (rating_distribution_consistency precision, polarization shape,
    // coherence classification, seller) may also legitimately transition, so
    // we only assert the forward implication (expected primary move =>
    // materialChangeCount >= 1), never the reverse.
    const identicalLastStep =
      JSON.stringify(scenario.points[i - 1]) === JSON.stringify(scenario.points[i]);

    lastStep = {
      rating: ratingDir2,
      satisfaction: satDir2,
      volume: volDir2,
      price: priceDir2,
      favorable,
      unfavorable,
      transition,
      expectPrimaryMaterial:
        transition || [ratingDir2, satDir2, volDir2, priceDir2].some((d) => d === 'up' || d === 'down'),
      identicalLastStep,
      anyRawNumericDiff,
    };
  }

  // numeric-tracked metrics whose availability flips at least once mid-series
  // (metric-history should record an availabilityTransition for them)
  const flips = (sel) => {
    const seq = AV.map(sel);
    return seq.some((v, i) => i > 0 && v !== seq[i - 1]);
  };
  const availabilityTransitionKeys = [];
  if (!single && flips((a) => a.ratingPresent)) availabilityTransitionKeys.push('rating_quality');
  if (!single && flips((a) => a.satPresent)) availabilityTransitionKeys.push('customer_satisfaction');
  if (!single && flips((a) => a.pricePresent)) availabilityTransitionKeys.push('price_observation');
  if (!single && flips((a) => a.reviewPresent)) availabilityTransitionKeys.push('review_volume');

  const unavailable = [];
  if (!lastAV.pricePresent) unavailable.push('price_observation');
  if (!lastAV.ratingPresent) unavailable.push('rating_quality', 'customer_satisfaction');
  if (!lastAV.distPresent) {
    unavailable.push('customer_satisfaction', 'rating_polarization');
  }

  return {
    single,
    timePoints: scenario.points.length,
    aggregates: aggrList.map((a) =>
      a
        ? {
            stars: a.stars,
            reviewsCount: a.reviewsCount,
            satisfaction: expectedSatisfaction(a),
            ratingTier: expectedRatingTier(a.stars),
            volumeTier: expectedVolumeTier(a.reviewsCount),
          }
        : null,
    ),
    rating: hasRating
      ? {
          first: first(ratingAv),
          last: last(ratingAv),
          direction: ratingDir,
          trend: ratingTrend,
          tierFirst: expectedRatingTier(first(ratingAv)),
          tierLast: lastAggr ? expectedRatingTier(lastAggr.stars) : null,
          assessableLast: lastAV.ratingPresent,
        }
      : { assessable: false },
    satisfaction: hasSat
      ? {
          first: round2(first(satAv)),
          last: round2(last(satAv)),
          direction: satDir,
          trend: satTrend,
          tierFirst: firstAggr ? expectedSatisfaction(firstAggr).tier : null,
          tierLast: lastAggr ? expectedSatisfaction(lastAggr).tier : null,
          assessableLast: lastAV.satPresent,
        }
      : { assessable: false },
    volume: hasVolume ? { first: first(volAv), last: last(volAv), direction: volDir, trend: volumeTrend } : { assessable: false },
    price: hasPrice ? { first: first(priceAv), last: last(priceAv), direction: priceDir, trend: priceTrend, assessableLast: lastAV.pricePresent } : { assessable: false },
    priceCoherenceLast: hasPrice
      ? (() => {
          const pt = scenario.points[scenario.points.length - 1];
          const omitted = new Set(pt.omit ?? []);
          if (typeof pt.listPrice !== 'number' || omitted.has('listPrice') || omitted.has('price')) return 'UNAVAILABLE';
          const diff = round2(pt.listPrice - pt.price);
          return diff > 0 ? 'price_below_list_price' : diff === 0 ? 'price_equals_list_price' : 'price_exceeds_list_price';
        })()
      : 'UNAVAILABLE',
    trajectoryHealth: health,
    driversHeadline: single ? null : driversHeadline(aggrList, AV),
    firstCaptureNulls: single,
    unavailableAtLast: [...new Set(unavailable)],
    availabilityTransitionKeys,
    lastStep,
  };
}

export const GOLDEN = RAW.map((s) => ({ ...s, expect: deriveExpectations(s) }));
