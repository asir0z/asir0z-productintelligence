import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

function createEvidence(type, value) {
  return {
    id: "ev-" + Math.random().toString(36).substring(2, 8),
    evidence_type: type,
    normalized_value: JSON.stringify(value)
  };
}

test('operational sales - handles zero denominator and explicit nulls', () => {
  const evidence = [
    createEvidence('operational_sales', {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      unitsSold: 0,
      returnUnits: 0,
      grossRevenue: { amount: 0, currency: 'USD' }
    })
  ];

  const { metrics } = analyzeListingSnapshot({ evidence });
  const units = metrics.find(m => m.key === 'units_sold');
  const revenue = metrics.find(m => m.key === 'gross_revenue');
  const returns = metrics.find(m => m.key === 'return_rate');

  assert.equal(units.state, 'AVAILABLE');
  assert.equal(units.value.count, 0);

  assert.equal(revenue.state, 'AVAILABLE');
  assert.equal(revenue.value.amount, 0);

  // Return rate unavailable if units sold is 0
  assert.equal(returns.state, 'UNAVAILABLE');
  assert.ok(returns.reason.includes('non-zero aggregated unitsSold'));
});

test('operational sales - aggregates across multiple periods', () => {
  const evidence = [
    createEvidence('operational_sales', {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      unitsSold: 100,
      returnUnits: 5,
      grossRevenue: { amount: 1000, currency: 'USD' }
    }),
    createEvidence('operational_sales', {
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      unitsSold: 150,
      returnUnits: 15,
      grossRevenue: { amount: 1500, currency: 'USD' }
    })
  ];

  const { metrics } = analyzeListingSnapshot({ evidence });
  const units = metrics.find(m => m.key === 'units_sold');
  const revenue = metrics.find(m => m.key === 'gross_revenue');
  const returns = metrics.find(m => m.key === 'return_rate');

  assert.equal(units.state, 'AVAILABLE');
  assert.equal(units.value.count, 250);

  assert.equal(revenue.state, 'AVAILABLE');
  assert.equal(revenue.value.amount, 2500);

  assert.equal(returns.state, 'AVAILABLE');
  assert.equal(returns.value.ratio, 8); // 20 / 250 = 8%
  assert.equal(returns.value.returns, 20);
  assert.equal(returns.value.sales, 250);
});

test('operational sales - currency mismatch rejects aggregation', () => {
  const evidence = [
    createEvidence('operational_sales', {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      unitsSold: 100,
      returnUnits: 5,
      grossRevenue: { amount: 1000, currency: 'USD' }
    }),
    createEvidence('operational_sales', {
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      unitsSold: 50,
      returnUnits: 0,
      grossRevenue: { amount: 800, currency: 'EUR' }
    })
  ];

  const { metrics } = analyzeListingSnapshot({ evidence });
  const revenue = metrics.find(m => m.key === 'gross_revenue');
  const units = metrics.find(m => m.key === 'units_sold');

  // Currency mismatch blocks revenue aggregation
  assert.equal(revenue.state, 'UNAVAILABLE');
  assert.ok(revenue.reason.includes('multiple currencies detected'));

  // But units sold is still 150
  assert.equal(units.state, 'AVAILABLE');
  assert.equal(units.value.count, 150);
});

test('operational sales - missing returns makes return rate unavailable', () => {
  const evidence = [
    createEvidence('operational_sales', {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      unitsSold: 100,
      // returnUnits is intentionally omitted (unknown, not mapped to zero)
      grossRevenue: { amount: 1000, currency: 'USD' }
    })
  ];

  const { metrics } = analyzeListingSnapshot({ evidence });
  const returns = metrics.find(m => m.key === 'return_rate');
  assert.equal(returns.state, 'UNAVAILABLE');
  assert.ok(returns.reason.includes('returnUnits to be known'));
});

test('operational sales - missing data does not map to zero', () => {
  const evidence = [
    createEvidence('operational_sales', {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31'
      // Empty period with just bounds
    })
  ];

  const { metrics } = analyzeListingSnapshot({ evidence });
  const returns = metrics.find(m => m.key === 'return_rate');
  const units = metrics.find(m => m.key === 'units_sold');
  const revenue = metrics.find(m => m.key === 'gross_revenue');

  assert.equal(units.state, 'UNAVAILABLE');
  assert.equal(revenue.state, 'UNAVAILABLE');
  assert.equal(returns.state, 'UNAVAILABLE');
});
