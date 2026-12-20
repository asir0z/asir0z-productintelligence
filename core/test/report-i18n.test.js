import { test } from 'node:test';
import assert from 'node:assert/strict';

import { localizeReason } from '../src/rendering/report-i18n.js';

// localizeReason is the one function every *-i18n.js consumer (live-i18n,
// report-export, finding-i18n) routes a MetricChange/Metric/warning "reason"
// string through. It had no direct test of its own — every dynamic-analyzer
// reason string was only ever exercised indirectly through a consumer, which
// is exactly how the missing-currency reason (added alongside a1e2e6f) went
// untranslated in TR until caught here.

test('EN passes any reason through verbatim, without consulting the TR tables', () => {
  assert.equal(localizeReason('en', 'currency changed (USD -> EUR); numeric price change not computed'),
    'currency changed (USD -> EUR); numeric price change not computed');
});

test('non-string/empty reasons pass through unchanged', () => {
  assert.equal(localizeReason('tr', null), null);
  assert.equal(localizeReason('tr', undefined), undefined);
  assert.equal(localizeReason('tr', ''), '');
});

test('TR: a currency mismatch reason is translated with both currency codes preserved', () => {
  const out = localizeReason('tr', 'currency changed (USD -> EUR); numeric price change not computed');
  assert.equal(out, 'para birimi değişti (USD -> EUR); sayısal fiyat değişimi hesaplanmadı');
});

test('TR: a missing-currency reason (history-analyzer.js) is translated, not left in English', () => {
  const out = localizeReason('tr', 'currency not recorded for at least one observation; numeric price change not computed');
  assert.equal(out, 'en az bir gözlemde para birimi kaydedilmemiş; sayısal fiyat değişimi hesaplanmadı');
});

test('TR: an unrecognized reason string falls back to English verbatim rather than throwing or leaking a key', () => {
  const out = localizeReason('tr', 'a brand new analyzer reason nobody has translated yet');
  assert.equal(out, 'a brand new analyzer reason nobody has translated yet');
});
