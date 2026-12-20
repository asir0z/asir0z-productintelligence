// Turns a controlled synthetic customer population into the two marketplace
// aggregates Lagrange's Amazon connector actually consumes:
//   - `stars`          : the displayed aggregate rating (nearest 0.1)
//   - `starsBreakdown` : integer per-star percentages that sum to exactly 100
//   - `reviewsCount`   : the population size
//
// The underlying per-customer star choices are the ground truth we design;
// the aggregates above are all Lagrange ever sees (see section 12 of the
// mission brief). This module performs, and documents, that reduction.

// counts: [c1, c2, c3, c4, c5] — number of synthetic customers who left each
// star rating. Returns the marketplace-aggregate shape plus the exact latent
// mean (before display rounding) for ground-truth reasoning.
export function aggregatesFromCounts(counts) {
  if (!Array.isArray(counts) || counts.length !== 5 || counts.some((c) => !Number.isInteger(c) || c < 0)) {
    throw new Error('aggregatesFromCounts requires five non-negative integer star counts');
  }
  const total = counts.reduce((s, c) => s + c, 0);
  if (total === 0) {
    return { total: 0, latentMean: null, stars: null, starsBreakdown: null, reviewsCount: 0 };
  }

  const latentMean = counts.reduce((s, c, i) => s + c * (i + 1), 0) / total;
  const displayedStars = Math.round(latentMean * 10) / 10;

  // Largest-remainder apportionment: integer percentages that sum to exactly
  // 100, mirroring how a marketplace UI shows a star breakdown.
  const exact = counts.map((c) => (c / total) * 100);
  const floors = exact.map((x) => Math.floor(x));
  let remainder = 100 - floors.reduce((s, x) => s + x, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const pct = floors.slice();
  for (let k = 0; k < remainder; k += 1) pct[order[k % 5].i] += 1;

  return {
    total,
    latentMean,
    stars: displayedStars,
    reviewsCount: total,
    // connector expects keys "1star".."5star"
    starsBreakdown: {
      '1star': pct[0],
      '2star': pct[1],
      '3star': pct[2],
      '4star': pct[3],
      '5star': pct[4],
    },
    // the normalized shares Lagrange will compute (share = pct/100 here since
    // they already sum to 100) — kept so ground truth can reason about
    // satisfiedShare / dissatisfiedShare without re-deriving them.
    shares: { 1: pct[0] / 100, 2: pct[1] / 100, 3: pct[2] / 100, 4: pct[3] / 100, 5: pct[4] / 100 },
  };
}

// Ground-truth customer_satisfaction reasoning, computed from the SAME
// integer-percentage breakdown Lagrange will receive (deterministic-analyzer
// renormalizes percentages that already sum to 100 to identical shares).
export function expectedSatisfaction(aggr) {
  const s = aggr.shares;
  const satisfiedShare = round6(s[4] + s[5]);
  const dissatisfiedShare = round6(s[1] + s[2]);
  const neutralShare = round6(s[3]);
  const netSatisfaction = round6(satisfiedShare - dissatisfiedShare);
  const rating = aggr.stars;
  let tier;
  if (satisfiedShare >= 0.85 && dissatisfiedShare <= 0.07 && rating >= 4.3) tier = 'strong';
  else if (satisfiedShare >= 0.7 && dissatisfiedShare <= 0.15) tier = 'solid';
  else if (satisfiedShare >= 0.5) tier = 'mixed';
  else if (satisfiedShare >= 0.3) tier = 'weak';
  else tier = 'poor';
  return { satisfiedShare, dissatisfiedShare, neutralShare, netSatisfaction, tier };
}

export function expectedRatingTier(stars) {
  return stars >= 4.5 ? 'excellent' : stars >= 4.0 ? 'good' : stars >= 3.0 ? 'mixed' : 'poor';
}

export function expectedVolumeTier(count) {
  return count < 10 ? 'very_low' : count < 50 ? 'low' : count < 200 ? 'moderate' : 'high';
}

// direction of a first→last move under a threshold gate (mirrors the
// materiality gates in history-analyzer.js / rating-trajectory.js). The delta
// is rounded to 2 decimals BEFORE the gate, exactly as metric-history.js
// (round2(last - first)) and history-analyzer.js (round(delta, 4)) do — so a
// boundary move like +0.10 stars counts as material, not lost to float noise.
export function gatedDirection(first, last, absThreshold) {
  const d = round2(last - first);
  if (Math.abs(d) < absThreshold) return 'flat';
  return d > 0 ? 'up' : 'down';
}

// trend classification identical to metric-history.js#numericSeries.
export function expectedTrend(values) {
  const v = values.filter((x) => typeof x === 'number');
  if (v.length < 2) return 'insufficient_data';
  const deltas = [];
  for (let i = 1; i < v.length; i += 1) deltas.push(round2(v[i] - v[i - 1]));
  const anyUp = deltas.some((d) => d > 0);
  const anyDown = deltas.some((d) => d < 0);
  if (!anyUp && !anyDown) return 'flat';
  if (anyUp && !anyDown) return 'increasing';
  if (anyDown && !anyUp) return 'decreasing';
  return 'fluctuating';
}

export function round6(n) {
  return Math.round(n * 1_000_000) / 1_000_000;
}
export function round2(n) {
  return Math.round(n * 100) / 100;
}
