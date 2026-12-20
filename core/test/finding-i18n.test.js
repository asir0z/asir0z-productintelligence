import { test } from 'node:test';
import assert from 'node:assert/strict';

import { localizeFindingClaim } from '../src/rendering/finding-i18n.js';

test('EN always returns the claim verbatim, regardless of finding_type', () => {
  const finding = { finding_type: 'notable_discount', claim: 'Listing is priced 12.53% below its list price (34.9 vs 39.9 USD).' };
  assert.equal(localizeFindingClaim(finding, {}, 'en'), finding.claim);
});

test('notable_discount recomposes from the discount_relation metric it cites, not by parsing the English claim', () => {
  const finding = { finding_type: 'notable_discount', claim: 'stale English claim, should be ignored' };
  const metrics = [{ key: 'discount_relation', value: { discountPct: 12.53, price: 34.9, listPrice: 39.9, currency: 'USD' } }];
  const tr = localizeFindingClaim(finding, { metrics }, 'tr');
  assert.match(tr, /%12\.53/);
  assert.match(tr, /34\.9/);
  assert.match(tr, /39\.9/);
  assert.match(tr, /USD/);
  assert.doesNotMatch(tr, /stale English claim/);
});

test('weak_customer_satisfaction recomposes tier + percentages from the customer_satisfaction metric', () => {
  const finding = { findingType: 'weak_customer_satisfaction', claim: 'ignored' };
  const metrics = [{ key: 'customer_satisfaction', value: { tier: 'weak', satisfiedShare: 0.4, dissatisfiedShare: 0.5 } }];
  const tr = localizeFindingClaim(finding, { metrics }, 'tr');
  assert.match(tr, /zayıf/);
  assert.match(tr, /%40/);
  assert.match(tr, /%50/);
});

test('sparse_data_warning recomposes present/expected/missing counts from data_completeness', () => {
  const finding = { finding_type: 'sparse_data_warning', claim: 'ignored' };
  const metrics = [{ key: 'data_completeness', value: { present: ['a', 'b'], missing: ['c'] } }];
  const tr = localizeFindingClaim(finding, { metrics }, 'tr');
  assert.match(tr, /\b3\b/);
  assert.match(tr, /\b2\b/);
  assert.match(tr, /eksik: c/);
});

test('rating_review_count_inconsistency recomposes and localizes the cited reason', () => {
  const finding = { finding_type: 'rating_review_count_inconsistency', claim: 'ignored' };
  const metrics = [{ key: 'rating_review_consistency', value: { reason: 'rating present without a review_count' } }];
  const tr = localizeFindingClaim(finding, { metrics }, 'tr');
  assert.match(tr, /puan var/);
});

test('recurring_customer_complaint localizes the frame but preserves theme + summary verbatim (source-captured text, never machine-translated)', () => {
  const finding = {
    finding_type: 'recurring_customer_complaint',
    claim: 'Recurring customer complaint theme "packaging" (2 quoted review fragments): Multiple customers reported the box arriving damaged..',
    evidence_ids: ['ev-1'],
  };
  const customerThemes = [
    { theme: 'packaging', summary: 'Multiple customers reported the box arriving damaged.', quoteCount: 2, evidenceId: 'ev-1' },
  ];
  const tr = localizeFindingClaim(finding, { customerThemes }, 'tr');
  assert.match(tr, /packaging/); // theme name verbatim, never translated
  assert.match(tr, /Multiple customers reported the box arriving damaged\./); // summary verbatim
  assert.match(tr, /2 yorum alıntısı/); // frame localized
  assert.doesNotMatch(tr, /Recurring customer complaint/); // English frame words gone
});

test('recurring_customer_praise uses the praise template, not the complaint one', () => {
  const finding = {
    finding_type: 'recurring_customer_praise',
    claim: 'Recurring customer praise theme "handmade look" (2 quoted review fragments): Customers love it.',
    evidenceIds: ['ev-2'],
  };
  const customerThemes = [{ theme: 'handmade look', summary: 'Customers love it.', quoteCount: 2, evidenceId: 'ev-2' }];
  const tr = localizeFindingClaim(finding, { customerThemes }, 'tr');
  assert.match(tr, /övgüsü/);
  assert.doesNotMatch(tr, /şikayeti/);
});

test('an unmatched theme (no evidenceId overlap) falls back to the English claim rather than throwing or fabricating', () => {
  const finding = { finding_type: 'recurring_customer_complaint', claim: 'original english claim', evidence_ids: ['missing-id'] };
  const tr = localizeFindingClaim(finding, { customerThemes: [] }, 'tr');
  assert.equal(tr, 'original english claim');
});

test('an unrecognized finding_type falls back to the English claim verbatim, never blank', () => {
  const finding = { finding_type: 'some_future_finding_type', claim: 'a brand new finding claim' };
  assert.equal(localizeFindingClaim(finding, {}, 'tr'), 'a brand new finding claim');
});
