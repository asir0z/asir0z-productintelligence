// Renders the real Lagrange components with metric-anomalies-v1 output built
// by Core itself (no hand-written anomaly objects), and asserts on markup:
// anomalies are shown with type, direction, compared values and observation
// times in EN + TR, and "not evaluated" is never presented as "no anomaly".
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
const { t } = await import("../lib/i18n.ts");
const { createServer } = await import("../../../core/src/server.js");
const { metricAnomaliesForResponse } = await import("../../../core/src/analysis/metric-anomalies.js");

// A real live-history bundle (fixture captures, temp SQLite, loopback).
async function liveHistoryBundle() {
  const dir = mkdtempSync(join(tmpdir(), "pi-anomaly-ui-"));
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
const LIVE = await liveHistoryBundle();

const freshness = (observedAt) => ({ key: "source_freshness", label: "Source freshness", state: "AVAILABLE", value: { ageHours: 1, tier: "fresh", observedAt }, evidenceIds: [] });
const price = (amount) => ({ key: "price_observation", label: "Price", state: "AVAILABLE", value: { amount, currency: "USD" }, evidenceIds: [] });
const bsr = (rank) => ({ key: "category_rank", label: "Best Sellers Rank", state: "AVAILABLE", value: { category: "Mugs", rank, ranks: [{ category: "Mugs", rank }] }, unit: "Mugs", evidenceIds: [] });

function anomaliesFor(rows, { withTimes = true } = {}) {
  return metricAnomaliesForResponse({
    analyses: rows.map((metrics, i) => ({
      analysisId: `a${i}`,
      generatedAt: `2026-10-1${i}T00:00:00.000Z`,
      metrics: [...metrics, ...(withTimes ? [freshness(`2026-10-1${i}T00:00:00.000Z`)] : [])],
    })),
  });
}

function render(metricAnomalies, locale) {
  const data = { ...LIVE, metricAnomalies };
  return renderToStaticMarkup(createElement(ReportSections, { data, locale, dataMode: "saved" }));
}
function section(html) {
  const match = html.match(/<section[^>]*data-section="anomalies"[^>]*>.*?<\/section>/s);
  assert.ok(match, "anomalies section rendered");
  return match[0];
}

test("a bundle without the metricAnomalies field (older Core) renders no Anomalies section at all", () => {
  const { metricAnomalies: _omit, ...older } = LIVE;
  assert.equal(Object.hasOwn(older, "metricAnomalies"), false);
  for (const locale of ["en", "tr"]) {
    const html = renderToStaticMarkup(createElement(ReportSections, { data: older, locale, dataMode: "cached" }));
    assert.doesNotMatch(html, /data-section="anomalies"/);
    assert.ok(!html.includes(t(locale, "section.anomalies")));
  }
});

test("live /v1/amazon/history responses now carry metricAnomalies and render the section", () => {
  assert.equal(LIVE.metricAnomalies.anomaliesId, "metric-anomalies-v1");
  for (const locale of ["en", "tr"]) {
    const html = renderToStaticMarkup(createElement(ReportSections, { data: LIVE, locale, dataMode: "cached" }));
    const anomalies = section(html);
    for (const check of LIVE.metricAnomalies.checks) {
      assert.ok(anomalies.includes(`data-check="${check.type}" data-status="${check.status}"`), `${locale}: ${check.type} status`);
    }
  }
});

test("the bundle the UI holds exports the same anomalies through Core's export route, EN + TR", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-anomaly-export-"));
  const server = createServer({ dbPath: join(dir, "pi.db") });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/amazon/export`;
    const bundle = { ...LIVE, metricAnomalies: anomaliesFor([[price(30), bsr(100)], [price(30), bsr(100)], [price(20), bsr(400)]]) };
    for (const [locale, heading] of [["en", "Anomalies"], ["tr", "Anomaliler"]]) {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ format: "txt", locale, report: bundle }) });
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes(locale === "tr" ? heading.toLocaleUpperCase("tr-TR") : heading.toUpperCase()), `${locale}: export heading`);
      for (const a of bundle.metricAnomalies.anomalies) {
        assert.ok(text.includes(t(locale, `anomalies.type.${a.type}`)), `${locale}: ${a.type} is in the export as in the UI`);
      }
      assert.doesNotMatch(text, /"analysisId"|\ba\d\b(?= )/);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("anomalies show type, direction, compared values and observation times, EN + TR", () => {
  const anomalies = anomaliesFor([[price(30), bsr(100)], [price(30), bsr(100)], [price(20), bsr(400)]]);
  assert.deepEqual(anomalies.anomalies.map((a) => a.type), ["price_all_time_low", "price_sudden_change", "bsr_shift"]);
  for (const locale of ["en", "tr"]) {
    const html = section(render(anomalies, locale));
    for (const type of ["price_all_time_low", "price_sudden_change", "bsr_shift"]) {
      assert.ok(html.includes(`data-anomaly="${type}"`), `${locale}: ${type} row`);
      assert.ok(html.includes(t(locale, `anomalies.type.${type}`)), `${locale}: ${type} label`);
    }
    assert.ok(html.includes("30 USD → 20 USD"), `${locale}: compared price values`);
    assert.ok(html.includes("#100 (Mugs) → #400 (Mugs)"), `${locale}: compared ranks`);
    assert.ok(html.includes(t(locale, "anomalies.bsr.up")), `${locale}: BSR worsening wording (higher rank number)`);
    assert.ok(html.includes(t(locale, "anomalies.direction.down")), `${locale}: price direction`);
    assert.ok(html.includes("-33.33%"), `${locale}: price change`);
    assert.ok(html.includes(t(locale, "anomalies.observedAt", { at: "2026-10-12T00:00:00.000Z" })), `${locale}: observation time`);
    assert.ok(html.includes(t(locale, "anomalies.comparedWith", { at: "2026-10-11T00:00:00.000Z" })), `${locale}: compared observation`);
    assert.ok(html.includes(t(locale, "anomalies.summary", { found: 3, latest: 3, evaluated: 3, total: 6 })), `${locale}: summary`);
    // Non-evaluated checks are listed with their reason.
    assert.ok(html.includes('data-check="rating_drop" data-status="unavailable"'));
    assert.ok(html.includes(t(locale, "anomalies.status.unavailable")));
  }
  // Favorable / unfavorable tones: a new low price is favorable, a worse BSR is not.
  const html = section(render(anomalies, "en"));
  assert.match(html, /border-emerald-800[^>]*>New lowest price/);
  assert.match(html, /border-red-800[^>]*>Best Sellers Rank shift/);
});

test("zero anomalies in evaluated checks says how many were evaluated — not a bare 'no anomaly'", () => {
  const anomalies = anomaliesFor([[price(30)], [price(29.5)]]);
  assert.equal(anomalies.anomalyCount, 0);
  for (const locale of ["en", "tr"]) {
    const html = section(render(anomalies, locale));
    assert.ok(html.includes(t(locale, "anomalies.noneEvaluated", { evaluated: 1 })), `${locale}: scoped empty state`);
    assert.ok(!html.includes(t(locale, "anomalies.nothingEvaluated")));
    assert.ok(html.includes('data-check="price_all_time_low" data-status="insufficient_data"'));
    assert.ok(html.includes(t(locale, "anomalies.status.insufficient_data")));
  }
});

test("when nothing could be evaluated (unknown source times) the UI says so, never 'no anomaly'", () => {
  const anomalies = anomaliesFor([[price(30)], [price(10)]], { withTimes: false });
  assert.equal(anomalies.status, "insufficient_data");
  for (const locale of ["en", "tr"]) {
    const html = section(render(anomalies, locale));
    assert.ok(html.includes(t(locale, "anomalies.nothingEvaluated").replaceAll('"', "&quot;")), `${locale}: explicit not-evaluated notice`);
    assert.ok(!html.includes(t(locale, "anomalies.noneEvaluated", { evaluated: 0 })));
    assert.ok(html.includes('data-check="price_sudden_change" data-status="unknown_source_time"'));
    assert.ok(html.includes(t(locale, "anomalies.status.unknown_source_time")));
    assert.ok(!html.includes("data-anomaly="), `${locale}: no fabricated anomaly`);
  }
});

test("omitted older anomalies are stated, EN + TR", () => {
  const anomalies = { ...anomaliesFor([[price(30)], [price(20)]]), omittedAnomalyCount: 7 };
  for (const locale of ["en", "tr"]) {
    assert.ok(section(render(anomalies, locale)).includes(t(locale, "anomalies.omitted", { count: 7 })));
  }
  assert.ok(!section(render(anomaliesFor([[price(30)], [price(20)]]), "en")).includes(t("en", "anomalies.omitted", { count: 0 })));
});

test("English UI wording reads correctly at a count of one", () => {
  const one = anomaliesFor([[price(30)], [price(20)]]);
  assert.equal(one.anomalyCount, 1);
  const html = section(render({ ...one, omittedAnomalyCount: 1 }, "en"));
  assert.ok(html.includes("Anomalies found: 1 (1 at the latest observation) · checks evaluated: 1/6"));
  assert.ok(html.includes("Older anomalies not shown: 1."));
  assert.doesNotMatch(html, /\b1 anomalies\b|\b1 older anomalies\b|1\/1 checks|in the 1 evaluated/);
});

test("a saved report with no history yet (metricAnomalies: null) explains the need for two analyses", () => {
  for (const locale of ["en", "tr"]) {
    const html = section(render(null, locale));
    assert.ok(html.includes(t(locale, "anomalies.need2")));
  }
});

test("every anomalies.* catalogue key exists in both locales", () => {
  for (const key of [
    "section.anomalies", "anomalies.need2", "anomalies.summary", "anomalies.noneEvaluated", "anomalies.nothingEvaluated",
    "anomalies.latest", "anomalies.omitted", "anomalies.observedAt", "anomalies.comparedWith", "anomalies.checks", "anomalies.observations", "anomalies.basis",
    ...["price_all_time_low", "price_sudden_change", "rating_drop", "review_count_jump", "review_count_decrease", "bsr_shift"].map((k) => `anomalies.type.${k}`),
    ...["evaluated", "insufficient_data", "unavailable", "unknown_source_time", "conflicting_observations"].map((k) => `anomalies.status.${k}`),
  ]) {
    assert.notEqual(t("en", key), key, `en: ${key}`);
    assert.notEqual(t("tr", key), key, `tr: ${key}`);
    assert.notEqual(t("tr", key), t("en", key), `tr is translated: ${key}`);
  }
});
