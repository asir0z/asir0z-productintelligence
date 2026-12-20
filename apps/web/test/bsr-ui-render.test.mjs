// Renders the real Lagrange components (server-side, react-dom/server) with
// Core-built data and asserts on the produced markup — not on catalogue
// strings — for the BSR trend gate, the comparison "Leader" scope and the
// locale-pinned rank formatting.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

register("./tsx-loader-hooks.mjs", import.meta.url);

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE = join(HERE, "..", "..", "..", "core");
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ReportSections } = await import("../components/lagrange/ReportSections.tsx");
const { DecisionResults } = await import("../components/lagrange/DecisionResults.tsx");
const { MetricCard } = await import("../components/lagrange/MetricCard.tsx");
const { t } = await import("../lib/i18n.ts");
const { createServer } = await import("../../../core/src/server.js");
const { buildMetricHistory } = await import("../../../core/src/analysis/metric-history.js");
const { compareListings } = await import("../../../core/src/analysis/comparison-analyzer.js");

// --- a real Core history bundle (fixture captures, temp SQLite, loopback) --
async function coreHistoryBundle() {
  const dir = mkdtempSync(join(tmpdir(), "pi-bsr-ui-render-"));
  const server = createServer({ fixturePath: join(CORE, "test", "fixtures", "amazon", "raw-product.json"), dbPath: join(dir, "pi.db") });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/amazon/history`;
    let bundle = null;
    for (const fixtureKey of ["capture_2", "capture_3"]) {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ asin: "B0FIXTURE1", fixtureKey }) });
      assert.equal(res.status, 200);
      bundle = await res.json();
    }
    return bundle;
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}
const BASE = await coreHistoryBundle();

const bsr = (category, rank) => ({ key: "category_rank", label: "Best Sellers Rank", state: "AVAILABLE", value: { category, rank, ranks: [{ category, rank }] }, unit: category, evidenceIds: [] });
const freshness = (observedAt) => ({ key: "source_freshness", label: "Source freshness", state: "AVAILABLE", value: { ageHours: 1, tier: "fresh", observedAt }, evidenceIds: [] });
// One analysis per rank; `observedAt[i]` is that analysis' source observation time (null = unknown/absent).
function bsrHistory(ranks, observedAt) {
  return buildMetricHistory({
    analyses: ranks.map((rank, i) => ({
      analysisId: `a${i}`,
      generatedAt: `2026-10-13T0${i}:00:00.000Z`,
      metrics: [bsr("Mugs", rank), ...(observedAt[i] ? [freshness(observedAt[i])] : [])],
    })),
  });
}

function renderHistory(metricHistory, locale) {
  const html = renderToStaticMarkup(createElement(ReportSections, { data: { ...BASE, metricHistory }, locale, dataMode: "cached" }));
  const row = html.match(/<tr[^>]*><td[^>]*>(Best Sellers Rank|Kategori sıralaması \(BSR\))<\/td>.*?<\/tr>/s);
  assert.ok(row, "BSR history row rendered");
  return { html, row: row[0] };
}

const DISTINCT = ["2026-10-12T00:00:00.000Z", "2026-10-12T06:00:00.000Z"];
const CACHED = ["2026-10-12T00:00:00.000Z", "2026-10-12T00:00:00.000Z"];

test("M-1 render: repeated (cached) source observation time → no colored BSR verdict or improvement delta, EN + TR", () => {
  const history = bsrHistory([141, 94], CACHED);
  assert.equal(history.sourceObservations.trendEligible, false);
  assert.equal(history.sourceObservations.trendIneligibilityReason, "shared_source_time");
  const series = history.metrics.find((m) => m.key === "category_rank");
  assert.equal(series.trend, "decreasing");
  assert.equal(series.netChange.abs, -47);

  for (const locale of ["en", "tr"]) {
    const { html, row } = renderHistory(history, locale);
    assert.doesNotMatch(row, /text-emerald-400|text-rose-400/, `${locale}: no green/red verdict color`);
    for (const key of ["history.bsr.improving", "history.bsr.regressing", "history.bsr.unchanged"]) {
      assert.ok(!row.includes(t(locale, key)), `${locale}: no "${t(locale, key)}"`);
    }
    assert.ok(!row.includes(t(locale, "history.bsr.deltaImprovement", { delta: 47 })), `${locale}: no improvement delta`);
    // Neutral, localized movement wording, raw ranks and the signed net change survive.
    assert.ok(row.includes(t(locale, "trend.decreasing")), `${locale}: neutral trend word`);
    assert.ok(row.includes(t(locale, "history.bsr.unverifiedMovement")), `${locale}: unverified movement note`);
    assert.ok(row.includes(">#141<") && row.includes(">#94 (Mugs)<"), `${locale}: raw first/last rank`);
    assert.ok(row.includes("-47 (-33.33%)"), `${locale}: neutral signed net change`);
    assert.ok(html.includes(t(locale, "history.noTrendVerdict")), `${locale}: section-level no-verdict notice`);
  }
});

test("M-1 render: an unknown source observation time is also ineligible → neutral BSR row", () => {
  const history = bsrHistory([128, 141], [DISTINCT[0], null]);
  assert.equal(history.sourceObservations.trendEligible, false);
  const { row } = renderHistory(history, "en");
  assert.doesNotMatch(row, /text-emerald-400|text-rose-400/);
  assert.ok(!row.includes(t("en", "history.bsr.regressing")));
  assert.ok(!row.includes(t("en", "history.bsr.deltaRegression", { delta: 13 })));
  assert.ok(row.includes(t("en", "trend.increasing")) && row.includes("+13 (10.16%)"));
});

test("M-1 render: distinct, increasing source observation times keep the lower-is-better BSR verdict, EN + TR", () => {
  const improving = bsrHistory([141, 94], DISTINCT);
  assert.equal(improving.sourceObservations.trendEligible, true);
  for (const locale of ["en", "tr"]) {
    const { row } = renderHistory(improving, locale);
    assert.ok(row.includes(`<span class="font-medium text-emerald-400">${t(locale, "history.bsr.improving")}</span>`), `${locale}: improvement verdict`);
    assert.ok(row.includes(t(locale, "history.bsr.deltaImprovement", { delta: 47 })), `${locale}: improvement delta`);
    assert.ok(!row.includes(t(locale, "history.bsr.unverifiedMovement")));
  }
  const { row: regressing } = renderHistory(bsrHistory([128, 141], DISTINCT), "en");
  assert.ok(regressing.includes(`<span class="font-medium text-rose-400">${t("en", "history.bsr.regressing")}</span>`));
  assert.ok(regressing.includes(t("en", "history.bsr.deltaRegression", { delta: 13 })));
});

test("M-1 render: absent sourceObservations (legacy report) is treated as unverified — documented decision", () => {
  // Same rule as rating-trajectory.js (`!sourceObservations?.trendEligible`): an
  // absent summary never proves distinct marketplace observations.
  const { sourceObservations, ...legacy } = bsrHistory([141, 94], DISTINCT);
  assert.equal(sourceObservations.trendEligible, true);
  const { html, row } = renderHistory(legacy, "en");
  assert.doesNotMatch(row, /text-emerald-400|text-rose-400/);
  assert.ok(!row.includes(t("en", "history.bsr.improving")));
  assert.ok(row.includes(t("en", "history.bsr.unverifiedMovement")));
  assert.ok(row.includes("-47 (-33.33%)"));
  // No section-level notice exists for a legacy summary; the row note carries it.
  assert.ok(!html.includes(t("en", "history.noTrendVerdict")));
});

test("M-1 render: category transition and incomparable history stay visible when trend is ineligible", () => {
  const history = buildMetricHistory({
    analyses: [
      { analysisId: "a0", generatedAt: "2026-10-13T00:00:00.000Z", metrics: [bsr("Mugs", 128), freshness(CACHED[0])] },
      { analysisId: "a1", generatedAt: "2026-10-13T01:00:00.000Z", metrics: [bsr("Mugs", 128), freshness(CACHED[1])] },
      { analysisId: "a2", generatedAt: "2026-10-13T02:00:00.000Z", metrics: [bsr("Teapots", 60), freshness(CACHED[1])] },
    ],
  });
  assert.equal(history.sourceObservations.trendEligible, false);
  for (const locale of ["en", "tr"]) {
    const { html, row } = renderHistory(history, locale);
    assert.ok(row.includes(t(locale, "history.bsr.categoryChanged", { from: "Mugs", to: "Teapots" })));
    assert.ok(row.includes(t(locale, "trend.insufficient_data")));
    assert.ok(!row.includes(t(locale, "history.bsr.unchanged")));
    assert.ok(html.includes(t(locale, "changes.transition.incomparable")), `${locale}: incomparable points in the observation table`);
  }
});

// --- M-2: comparison "Leader" is BSR-only ---------------------------------
function decisionWith(comparison) {
  const at = "2026-10-12T12:00:00.000Z";
  return {
    runId: "r1",
    requestId: "rq1",
    decision: { id: "d1", listingId: "l1", items: [], missingEvidence: [], nextBestInformation: [], inputsUsed: { product: true, competitor: true, customer: false, temporal: false }, generatedAt: at },
    subjectReport: BASE.reportModel,
    comparison: { id: "c1", subjects: [{ id: "s1", label: "Our Mug" }, { id: "s2", label: "Rival Mug" }], generatedAt: at, ...comparison },
    competitorErrors: [],
  };
}
const SUBJECTS = [
  { id: "s1", label: "Our Mug", metrics: [
    { key: "price_observation", label: "Price", state: "AVAILABLE", value: { amount: 19.99, currency: "USD" }, unit: "USD", evidenceIds: [] },
    { key: "rating_quality", label: "Rating", state: "AVAILABLE", value: { rating: 4.6 }, evidenceIds: [] },
    { key: "review_volume", label: "Reviews", state: "AVAILABLE", value: { count: 900 }, evidenceIds: [] },
    bsr("Mugs", 94),
  ] },
  { id: "s2", label: "Rival Mug", metrics: [
    { key: "price_observation", label: "Price", state: "AVAILABLE", value: { amount: 24.5, currency: "USD" }, unit: "USD", evidenceIds: [] },
    { key: "rating_quality", label: "Rating", state: "AVAILABLE", value: { rating: 4.1 }, evidenceIds: [] },
    { key: "review_volume", label: "Reviews", state: "AVAILABLE", value: { count: 1200 }, evidenceIds: [] },
    bsr("Mugs", 128),
  ] },
];

function dimensionBlocks(html) {
  // Each dimension renders as one bordered block; split on its wrapper.
  return html.split('<div class="border-l-2 border-zinc-800 pl-3 text-sm">').slice(1);
}

test("M-2 render: price/rating carry a Core leader but render no Leader pill; BSR keeps its rank leader, EN + TR", () => {
  const comparison = compareListings({ subjects: SUBJECTS });
  const byKey = Object.fromEntries(comparison.dimensions.map((d) => [d.key, d]));
  // Core still computes the polarity leader — the comparison logic is unchanged.
  assert.equal(byKey.price_observation.leaderSubjectId, "s1");
  assert.equal(byKey.rating_quality.leaderSubjectId, "s1");
  assert.equal(byKey.category_rank.leaderSubjectId, "s1");
  assert.equal(byKey.category_rank.gap, 34);

  for (const locale of ["en", "tr"]) {
    const html = renderToStaticMarkup(createElement(DecisionResults, { data: decisionWith(comparison), locale }));
    const blocks = dimensionBlocks(html);
    assert.equal(blocks.length, comparison.dimensions.length);
    const leaderWord = locale === "en" ? "Leader:" : "Lider:";
    const withLeader = blocks.filter((b) => b.includes(leaderWord));
    assert.equal(withLeader.length, 1, `${locale}: exactly one Leader pill`);
    assert.ok(withLeader[0].includes(t(locale, "comparison.leader", { name: "Our Mug", gap: 34 })), `${locale}: BSR rank leader`);
    assert.ok(withLeader[0].includes(t(locale, "comparison.bsrMethodology")));
    const price = blocks.find((b) => b.includes("19.99"));
    assert.ok(price, `${locale}: price dimension rendered`);
    assert.ok(!price.includes(leaderWord), `${locale}: no overall value judgment for price`);
    // Main's neutral caveat is still shown for price.
    assert.ok(price.includes(locale === "en" ? "does not establish which listing is the better value" : "hangi ilanın daha iyi değer olduğunu göstermez"));
  }
});

// --- L-3: BSR ranks follow the selected app locale -------------------------
const MULTI = { key: "category_rank", label: "Best Sellers Rank", state: "AVAILABLE", value: { category: "Kitchen & Dining", rank: 1234, ranks: [{ category: "Kitchen & Dining", rank: 1234 }, { category: "Mugs", rank: 12345 }] }, unit: "Kitchen & Dining", confidence: null, method: "category-rank-v1", reason: null, evidenceIds: [], computedAt: "2026-10-12T12:00:00.000Z" };
const card = (locale) => renderToStaticMarkup(createElement(MetricCard, { metric: MULTI, locale }));

test("L-3 render: EN groups BSR ranks as en-US, TR as tr-TR", () => {
  const en = card("en");
  assert.ok(en.includes(">#1,234<") && en.includes(">#12,345<"), en);
  const tr = card("tr");
  assert.ok(tr.includes(">#1.234<") && tr.includes(">#12.345<"), tr);
});

test("L-3 render: a mismatched browser/runtime default locale cannot change the app-locale rank format", () => {
  // Emulate a browser whose language differs from the app locale: every
  // locale-less number formatting call now yields the "wrong" grouping.
  const OriginalNumberFormat = Intl.NumberFormat;
  const originalToLocaleString = Number.prototype.toLocaleString;
  try {
    for (const [browser, app, expected] of [["tr-TR", "en", ["#1,234", "#12,345"]], ["en-US", "tr", ["#1.234", "#12.345"]], ["de-CH", "en", ["#1,234", "#12,345"]]]) {
      Intl.NumberFormat = function (locales, options) { return new OriginalNumberFormat(locales ?? browser, options); };
      Number.prototype.toLocaleString = function (locales, options) { return originalToLocaleString.call(this, locales ?? browser, options); };
      assert.notEqual((1234).toLocaleString(), app === "en" ? "1,234" : "1.234", `emulated ${browser} default really differs`);
      const html = card(app);
      for (const text of expected) assert.ok(html.includes(`>${text}<`), `${browser} browser, ${app} app: ${text}`);
    }
  } finally {
    Intl.NumberFormat = OriginalNumberFormat;
    Number.prototype.toLocaleString = originalToLocaleString;
  }
});

test("L-3 render: identical markup for repeated renders of a locale (no runtime-locale input to hydrate against)", () => {
  assert.equal(card("en"), card("en"));
  assert.equal(card("tr"), card("tr"));
});
