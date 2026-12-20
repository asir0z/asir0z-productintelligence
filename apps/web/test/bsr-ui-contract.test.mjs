import test from "node:test";
import assert from "node:assert/strict";
import { t } from "../lib/i18n.ts";
import { localizeMetricFieldValue, localizeHistoryResponse, localizeDecisionResponse } from "../../../core/src/rendering/live-i18n.js";
import { compareListings } from "../../../core/src/analysis/comparison-analyzer.js";
import { compareAnalyses } from "../../../core/src/analysis/history-analyzer.js";
import { buildMetricHistory } from "../../../core/src/analysis/metric-history.js";
import { analyzeListingSnapshot } from "../../../core/src/analysis/deterministic-analyzer.js";

test("i18n: BSR metric keys translate accurately in English and Turkish", () => {
  // Primary BSR format
  assert.equal(t("en", "metric.bsr.primary", { rank: 128, category: "Mugs" }), "#128 in Mugs");
  assert.equal(t("tr", "metric.bsr.primary", { rank: 128, category: "Mugs" }), "#128 (Mugs)");

  // Other categories count
  assert.equal(t("en", "metric.bsr.otherRanks", { count: 2 }), "Other categories (2)");
  assert.equal(t("tr", "metric.bsr.otherRanks", { count: 2 }), "Diğer kategoriler (2)");

  // Methodology disclaimer (BSR is relative category snapshot, not sales volume or revenue)
  const enNote = t("en", "metric.bsr.methodologyNote");
  const trNote = t("tr", "metric.bsr.methodologyNote");
  assert.match(enNote, /Best Sellers Rank \(BSR\) is a relative category snapshot/);
  assert.match(enNote, /not a sales volume or revenue estimate/);
  assert.match(trNote, /Kategori Sıralaması \(BSR\)/);
  assert.match(trNote, /satış adedi, ciro veya talep tahmini değildir/);
});

test("i18n: BSR history keys translate movement and semantic direction", () => {
  // Rank movement labels (lower is favorable)
  assert.equal(t("en", "history.bsr.improving"), "rank improvement");
  assert.equal(t("tr", "history.bsr.improving"), "sıralama iyileşmesi");

  assert.equal(t("en", "history.bsr.regressing"), "rank regression");
  assert.equal(t("tr", "history.bsr.regressing"), "sıralama gerilemesi");

  assert.equal(t("en", "history.bsr.unchanged"), "rank unchanged");
  assert.equal(t("tr", "history.bsr.unchanged"), "sıralama değişmedi");

  // Deltas
  assert.equal(t("en", "history.bsr.deltaImprovement", { delta: 47 }), "improved by 47 spots");
  assert.equal(t("tr", "history.bsr.deltaImprovement", { delta: 47 }), "47 sıra iyileşti");

  assert.equal(t("en", "history.bsr.deltaRegression", { delta: 13 }), "regressed by 13 spots");
  assert.equal(t("tr", "history.bsr.deltaRegression", { delta: 13 }), "13 sıra geriledi");

  // Incomparable category transition
  const enCat = t("en", "history.bsr.categoryChanged", { from: "Mugs", to: "Kitchen" });
  const trCat = t("tr", "history.bsr.categoryChanged", { from: "Mugs", to: "Kitchen" });
  assert.match(enCat, /Category changed \(Mugs → Kitchen\); rank delta not comparable/);
  assert.match(trCat, /Kategori değişti \(Mugs → Kitchen\); sıralama farkı karşılaştırılamaz/);
});

test("i18n: BSR competitor comparison translations and warnings", () => {
  assert.equal(t("en", "comparison.leader", { name: "Mug A", gap: 34 }), "Leader: Mug A (leads by 34 spots)");
  assert.equal(t("tr", "comparison.leader", { name: "Mug A", gap: 34 }), "Lider: Mug A (34 sıra önde)");

  assert.equal(t("en", "comparison.mismatchedUnitsBadge"), "Different categories");
  assert.equal(t("tr", "comparison.mismatchedUnitsBadge"), "Farklı kategoriler");

  assert.equal(
    t("en", "comparison.mismatchedUnitsWarning", { units: "Mugs vs Kitchen" }),
    "Cannot compare ranks across different categories (Mugs vs Kitchen)"
  );
  assert.equal(
    t("tr", "comparison.mismatchedUnitsWarning", { units: "Mugs vs Kitchen" }),
    "Farklı kategorilerdeki sıralamalar doğrudan karşılaştırılamaz (Mugs vs Kitchen)"
  );

  const enMethodology = t("en", "comparison.bsrMethodology");
  const trMethodology = t("tr", "comparison.bsrMethodology");
  assert.match(enMethodology, /BSR reflects relative category position at capture time/);
  assert.match(enMethodology, /not an estimate of sales volume, revenue, or conversion rate/);
  assert.match(trMethodology, /BSR yakalama anındaki göreceli kategori konumunu yansıtır/);
  assert.match(trMethodology, /satış adedi, ciro veya dönüşüm oranı tahmini değildir/);
});

test("UI contract: BSR AVAILABLE metric card data structure with multi-category ranks", () => {
  const evidence = [{
    id: "ev-bsr-1",
    evidence_type: "category_rank",
    raw_value: JSON.stringify([
      { category: "Mugs", rank: 128 },
      { category: "Kitchen & Dining", rank: 1420 }
    ]),
    normalized_value: JSON.stringify([
      { category: "Mugs", rank: 128 },
      { category: "Kitchen & Dining", rank: 1420 }
    ]),
    confidence: 0.9,
    source_type: "EXTRACTED_BSR",
    captured_at: "2026-10-12T12:00:00.000Z"
  }];

  const res = analyzeListingSnapshot({ evidence });
  const bsr = res.metrics.find((m) => m.key === "category_rank");

  assert.ok(bsr);
  assert.equal(bsr.state, "AVAILABLE");
  assert.equal(bsr.value.rank, 128);
  assert.equal(bsr.value.category, "Mugs");
  assert.equal(bsr.value.ranks.length, 2);
  assert.equal(bsr.value.ranks[0].rank, 128);
  assert.equal(bsr.value.ranks[0].category, "Mugs");
  assert.equal(bsr.value.ranks[1].rank, 1420);
  assert.equal(bsr.value.ranks[1].category, "Kitchen & Dining");

  // Verify no fabricated fields
  assert.equal(bsr.value.salesVolume, undefined);
  assert.equal(bsr.value.revenue, undefined);
  assert.equal(bsr.value.demandEstimate, undefined);
});

test("UI contract: BSR UNAVAILABLE metric card carries honest reason and null value", () => {
  const res = analyzeListingSnapshot({ evidence: [] });
  const bsr = res.metrics.find((m) => m.key === "category_rank");

  assert.ok(bsr);
  assert.equal(bsr.state, "UNAVAILABLE");
  assert.equal(bsr.value, null);
  assert.match(bsr.reason, /no category_rank evidence captured/);
});

test("UI contract: history BSR movement honors lower_favorable semantics", () => {
  const t0 = "2026-10-10T12:00:00.000Z";
  const t1 = "2026-10-11T12:00:00.000Z";

  // Case 1: Rank improves from 141 -> 94
  const baselineImproving = {
    metrics: [{
      key: "category_rank",
      label: "Category Rank",
      state: "AVAILABLE",
      value: { category: "Mugs", rank: 141 },
      unit: "rank"
    }]
  };
  const currentImproving = {
    metrics: [{
      key: "category_rank",
      label: "Category Rank",
      state: "AVAILABLE",
      value: { category: "Mugs", rank: 94 },
      unit: "rank"
    }]
  };

  const historyImproving = compareAnalyses({
    previous: { analysisId: "a0", generatedAt: t0, metrics: baselineImproving.metrics },
    current: { analysisId: "a1", generatedAt: t1, metrics: currentImproving.metrics }
  });

  const changeImproving = historyImproving.changes.find((c) => c.key === "category_rank");
  assert.ok(changeImproving);
  assert.equal(changeImproving.delta, -47);
  assert.equal(changeImproving.favorable, true); // Improvement!
  assert.equal(changeImproving.direction, "down"); // Numeric rank decreased (141 -> 94)

  // Case 2: Rank regresses from 128 -> 141
  const baselineRegressing = {
    metrics: [{
      key: "category_rank",
      label: "Category Rank",
      state: "AVAILABLE",
      value: { category: "Mugs", rank: 128 },
      unit: "rank"
    }]
  };
  const currentRegressing = {
    metrics: [{
      key: "category_rank",
      label: "Category Rank",
      state: "AVAILABLE",
      value: { category: "Mugs", rank: 141 },
      unit: "rank"
    }]
  };

  const historyRegressing = compareAnalyses({
    previous: { analysisId: "a0", generatedAt: t0, metrics: baselineRegressing.metrics },
    current: { analysisId: "a1", generatedAt: t1, metrics: currentRegressing.metrics }
  });

  const changeRegressing = historyRegressing.changes.find((c) => c.key === "category_rank");
  assert.ok(changeRegressing);
  assert.equal(changeRegressing.delta, 13);
  assert.equal(changeRegressing.favorable, false); // Regression!
  assert.equal(changeRegressing.direction, "up"); // Numeric rank increased (128 -> 141)
});

test("UI contract: history BSR category change guards against fabricated numeric delta", () => {
  const t0 = "2026-10-10T12:00:00.000Z";
  const t1 = "2026-10-11T12:00:00.000Z";

  const baseline = {
    metrics: [{
      key: "category_rank",
      label: "Category Rank",
      state: "AVAILABLE",
      value: { category: "Mugs", rank: 128 },
      unit: "rank"
    }]
  };
  const current = {
    metrics: [{
      key: "category_rank",
      label: "Category Rank",
      state: "AVAILABLE",
      value: { category: "Novelty Drinkware", rank: 94 },
      unit: "rank"
    }]
  };

  const history = compareAnalyses({
    previous: { analysisId: "a0", generatedAt: t0, metrics: baseline.metrics },
    current: { analysisId: "a1", generatedAt: t1, metrics: current.metrics }
  });

  const change = history.changes.find((c) => c.key === "category_rank");
  assert.ok(change);
  assert.equal(change.transition, "incomparable");
  assert.equal(change.delta, null);
  assert.equal(change.pctChange, null);
  assert.equal(change.favorable, null);
  assert.match(change.reason, /category changed/);
});

test("UI contract: metric history time series builds comparable points for same category and guards changes", () => {
  const analyses = [
    {
      analysisId: "a1",
      generatedAt: "2026-10-01T00:00:00.000Z",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 150 }, unit: "rank" }]
    },
    {
      analysisId: "a2",
      generatedAt: "2026-10-02T00:00:00.000Z",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 120 }, unit: "rank" }]
    },
    {
      analysisId: "a3",
      generatedAt: "2026-10-03T00:00:00.000Z",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 100 }, unit: "rank" }]
    }
  ];

  const series = buildMetricHistory({ listingId: "lst-1", analyses });
  const bsrSeries = series.metrics.find((m) => m.key === "category_rank");

  assert.ok(bsrSeries);
  assert.equal(bsrSeries.first, 150);
  assert.equal(bsrSeries.last, 100);
  assert.equal(bsrSeries.trend, "decreasing"); // Numerically decreasing = rank improving
  assert.equal(bsrSeries.netChange.abs, -50); // Improved by 50 spots
  assert.equal(bsrSeries.points.length, 3);
  assert.ok(bsrSeries.points.every((p) => p.comparable === true));
});

test("UI contract: competitor comparison selects lower rank as leader in same category", () => {
  const subjects = [
    {
      id: "subj-1",
      label: "Our Ceramic Mug",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 94 }, unit: "rank" }]
    },
    {
      id: "subj-2",
      label: "Competitor Travel Mug",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 128 }, unit: "rank" }]
    }
  ];

  const comparison = compareListings({ subjects });
  const dim = comparison.dimensions.find((d) => d.key === "category_rank");

  assert.ok(dim);
  assert.equal(dim.state, "AVAILABLE");
  assert.equal(dim.comparability, "COMPARABLE");
  assert.equal(dim.leaderSubjectId, "subj-1"); // 94 is leader over 128
  assert.equal(dim.gap, 34);
});

test("UI contract: competitor comparison yields MISMATCHED_UNITS across different categories", () => {
  const subjects = [
    {
      id: "subj-1",
      label: "Mug A",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 94 }, unit: "rank" }]
    },
    {
      id: "subj-2",
      label: "Plate B",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Dinnerware", rank: 45 }, unit: "rank" }]
    }
  ];

  const comparison = compareListings({ subjects });
  const dim = comparison.dimensions.find((d) => d.key === "category_rank");

  assert.ok(dim);
  assert.equal(dim.comparability, "MISMATCHED_UNITS");
  assert.equal(dim.leaderSubjectId, null);
  assert.equal(dim.gap, null);
  assert.match(dim.observation, /mismatched units/);
});

test("UI contract: competitor comparison yields PARTIAL/INSUFFICIENT when one subject lacks BSR", () => {
  const subjects = [
    {
      id: "subj-1",
      label: "Mug A",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "AVAILABLE", value: { category: "Mugs", rank: 94 }, unit: "rank" }]
    },
    {
      id: "subj-2",
      label: "Mug B",
      metrics: [{ key: "category_rank", label: "Category Rank", state: "UNAVAILABLE", value: null, unit: "rank", reason: "missing" }]
    }
  ];

  const comparison = compareListings({ subjects });
  const dim = comparison.dimensions.find((d) => d.key === "category_rank");

  assert.ok(dim);
  assert.equal(dim.state, "PARTIAL");
  assert.equal(dim.comparability, "INSUFFICIENT");
  assert.equal(dim.leaderSubjectId, null);
  assert.equal(dim.gap, null);
  assert.match(dim.observation, /only one subject has this evidence/);
});

test("UI contract: Turkish live localization localizes category_rank reasons, labels, and implications", () => {
  // The reasons are the analyzer's own output, not hand-written strings.
  const invalidRow = { id: "ev-bsr-bad", evidence_type: "category_rank", raw_value: JSON.stringify([{ category: "Mugs", rank: "12.5" }]), normalized_value: JSON.stringify([{ category: "Mugs", rank: "12.5" }]), confidence: 0.9 };
  const invalidBsr = analyzeListingSnapshot({ evidence: [invalidRow] }).metrics.find((m) => m.key === "category_rank");
  const missingBsr = analyzeListingSnapshot({ evidence: [] }).metrics.find((m) => m.key === "category_rank");
  assert.equal(invalidBsr.state, "UNAVAILABLE");
  assert.equal(invalidBsr.reason, "category_rank evidence contains no valid category and positive integer rank");
  assert.equal(missingBsr.reason, "no category_rank evidence captured");
  const comparison = {
    id: "comp-1",
    subjects: [{ id: "s1", label: "Ürün 1" }, { id: "s2", label: "Ürün 2" }],
    dimensions: [
      {
        key: "category_rank",
        label: "Best Sellers Rank",
        state: "AVAILABLE",
        values: [
          { subjectId: "s1", label: "Ürün 1", state: "AVAILABLE", scalarValue: 94, unit: "rank", evidenceIds: [] },
          { subjectId: "s2", label: "Ürün 2", state: "AVAILABLE", scalarValue: 128, unit: "rank", evidenceIds: [] }
        ],
        observation: "Best Sellers Rank: Ürün 1=94 rank; Ürün 2=128 rank.",
        leaderSubjectId: "s1",
        gap: 34,
        comparability: "COMPARABLE",
        evidenceIds: [],
        implication: "A lower category rank (BSR) indicates a stronger relative position within that category at capture time.",
        method: "test"
      }
    ],
    generatedAt: "2026-10-12T12:00:00.000Z"
  };

  const decisionResponse = {
    runId: "r1",
    requestId: "rq1",
    decision: { id: "d1", listingId: "lst-1", items: [], missingEvidence: [], nextBestInformation: [], inputsUsed: { product: true, competitor: true, customer: false, temporal: false }, generatedAt: "2026-10-12T12:00:00.000Z" },
    subjectReport: {
      identity: { platform: "amazon", externalId: "B001", canonicalUrl: null, marketplace: "amazon.com" },
      summary: { title: "Test", brand: "Test", status: "ok", metricCount: 1, availableMetricCount: 1, findingCount: 0, insightCount: 0 },
      evidence: { citedEvidenceIds: [] },
      metrics: [invalidBsr, missingBsr],
      findings: [],
      risks: [],
      opportunities: [],
      intelligenceInsights: [],
      customerThemes: [],
      changeSince: null,
      sourceMetadata: { analyzer: "test", intelligenceMode: "test", snapshotId: null, analysisId: null, warnings: [] },
      generatedAt: "2026-10-12T12:00:00.000Z"
    },
    comparison,
    competitorErrors: []
  };

  const localized = localizeDecisionResponse(decisionResponse, "tr");
  const [bsrMetric, bsrMissing] = localized.subjectReport.metrics;
  assert.equal(bsrMetric.label, "Kategori sıralaması (BSR)");
  assert.equal(bsrMetric.reason, "kategori sıralaması (BSR) kanıtı geçerli bir kategori ve pozitif tam sayı sıralaması içermiyor");
  assert.equal(bsrMissing.reason, "kategori sıralaması (BSR) kanıtı yakalanmadı");
  // EN keeps Core's own wording.
  assert.equal(localizeDecisionResponse(decisionResponse, "en").subjectReport.metrics[0].reason, invalidBsr.reason);

  const bsrDim = localized.comparison.dimensions[0];
  assert.equal(bsrDim.label, "Kategori sıralaması (BSR)");
  assert.match(bsrDim.implication, /Daha düşük bir kategori sıralaması \(BSR\)/);
  assert.match(bsrDim.implication, /satış adedi, ciro veya dönüşüm oranı tahmini içermez/);
});

test("UI contract: category change at the latest point shows the current rank and no unchanged/delta claim (EN/TR)", () => {
  const point = (id, minute, category, rank) => ({
    analysisId: id,
    generatedAt: `2026-10-13T00:0${minute}:00.000Z`,
    metrics: [{ key: "category_rank", label: "Best Sellers Rank", state: "AVAILABLE", value: { category, rank, ranks: [{ category, rank }] }, unit: category }],
  });
  const metricHistory = buildMetricHistory({ analyses: [point("a1", 0, "Mugs", 128), point("a2", 1, "Mugs", 128), point("a3", 2, "Teapots", 60)] });
  const bsr = metricHistory.metrics.find((m) => m.key === "category_rank");
  assert.equal(bsr.last, 60);
  assert.equal(bsr.unit, "Teapots");
  assert.equal(bsr.netChange, null);
  assert.equal(bsr.trend, "insufficient_data"); // never "flat" → "rank unchanged"
  assert.deepEqual(bsr.points.map((p) => p.comparable), [false, false, true]);
  assert.deepEqual(bsr.unitTransitions.map((u) => [u.fromUnit, u.toUnit]), [["Mugs", "Teapots"]]);

  assert.equal(t("en", "history.bsr.categoryChanged", { from: "Mugs", to: "Teapots" }), "Category changed (Mugs → Teapots); rank delta not comparable");
  assert.equal(t("tr", "history.bsr.categoryChanged", { from: "Mugs", to: "Teapots" }), "Kategori değişti (Mugs → Teapots); sıralama farkı karşılaştırılamaz");

  const tr = localizeHistoryResponse({ reportModel: { metrics: [], findings: [], insights: [] }, history: null, metricHistory, ratingTrajectory: null, satisfactionDrivers: null }, "tr");
  const trBsr = tr.metricHistory.metrics.find((m) => m.key === "category_rank");
  assert.deepEqual(trBsr.unitTransitions, bsr.unitTransitions);
  assert.equal(trBsr.last, 60);
});
