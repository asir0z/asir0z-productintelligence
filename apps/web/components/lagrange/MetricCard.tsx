"use client";

import { useState } from "react";
import type { CoreMetric } from "@/types/core";
import { formatInteger, t, type Locale } from "@/lib/i18n";
import { EvidenceRow } from "./EvidenceSources";
import { localizeMetricFieldValue } from "@/lib/core-rendering";
import { StatusPill } from "./StatusPill";

// Renders exactly what Core returned for one Metric: AVAILABLE and
// UNAVAILABLE are first-class states, not a "0" or a blank. Value CONTENTS
// are still printed generically (key: value pairs) rather than a per-metric
// hand-written formatter, so this can never silently drift from what Core's
// deterministic-analyzer.js actually computes — but presentation (state
// label, field-name casing, and the raw internal `method` string) is
// business-readable by default, with the full technical detail one click
// away rather than always-on. Progressive disclosure, not less information.
export function MetricCard({ metric, locale }: { metric: CoreMetric; locale: Locale }) {
  const [showDetails, setShowDetails] = useState(false);
  const isAvailable = metric.state === "AVAILABLE";
  const hasProvenance = Boolean(metric.method) || metric.confidence != null || metric.evidenceIds.length > 0;

  return (
    <div className="min-w-0 border border-zinc-800 bg-zinc-900/50 p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-zinc-200">{metric.label}</p>
        <StatusPill tone={isAvailable ? "ok" : "neutral"}>
          {t(locale, isAvailable ? "metric.available" : "metric.notAvailable")}
        </StatusPill>
      </div>
      {isAvailable ? (
        metric.key === "category_rank" ? (
          <CategoryRankCardContent value={metric.value} locale={locale} />
        ) : (
          <dl className="mt-2 space-y-0.5">
            {Object.entries(metric.value ?? {}).map(([field, value]) => (
              <div key={field} className="flex justify-between gap-3 text-xs">
                <dt className="shrink-0 text-zinc-500">{fieldLabel(field, locale)}</dt>
                {/* min-w-0 + break-words: a long/nested value (e.g. an
                    uncertainty-model object) must wrap and stay inside this
                    card, never overflow into a neighboring card — a real
                    layout break a rendered-browser pass caught that no amount
                    of JSX review would have. */}
                <dd className="min-w-0 break-words text-right font-mono text-zinc-300">{formatScalar(localizeMetricFieldValue(metric.key, field, value, locale))}</dd>
              </div>
            ))}
          </dl>
        )
      ) : (
        <p className="mt-2 text-xs italic text-zinc-500">{metric.reason}</p>
      )}

      {hasProvenance && (
        <div className="mt-2 border-t border-zinc-800/70 pt-1.5">
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="text-[11px] text-zinc-500 underline decoration-dotted hover:text-zinc-300"
          >
            {metric.evidenceIds.length > 0
              ? `${metric.evidenceIds.length === 1 ? t(locale, "metric.source") : t(locale, "metric.sources", { count: metric.evidenceIds.length })} — ${showDetails ? t(locale, "metric.hideDetails") : t(locale, "metric.showDetails")}`
              : showDetails
                ? t(locale, "metric.hideDetails")
                : t(locale, "metric.showDetails")}
          </button>
          {showDetails && (
            <div className="mt-1 text-[11px] leading-relaxed text-zinc-600">
              {metric.method && (
                <p>
                  {t(locale, "metric.howComputed")}: {metric.method}
                </p>
              )}
              {metric.confidence != null && (
                <p>
                  {t(locale, "metric.confidence")}: {metric.confidence}
                </p>
              )}
              {metric.evidenceIds.length > 0 && (
                <div>
                  <p className="text-zinc-600">{t(locale, "metric.evidenceIds")}:</p>
                  <ul className="mt-0.5 space-y-1">
                    {metric.evidenceIds.map((id, index) => (
                      <EvidenceRow key={id} id={id} index={index + 1} locale={locale} />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// rating -> Rating, satisfiedShare -> Satisfied Share, bucketShares -> Bucket
// Shares. A pure string transform, no per-metric knowledge — stays generic
// by construction, same as the rest of this component.
function humanizeFieldName(field: string): string {
  const spaced = field.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function fieldLabel(field: string, locale: Locale): string {
  const key = `metric.field.${field}`;
  const label = t(locale, key);
  return label === key ? humanizeFieldName(field) : label;
}

// An array of internal snake_case tokens (e.g. data_completeness's
// present/missing evidence-type lists) is common enough, and simple enough
// to humanize generically, that it's worth a dedicated case rather than
// falling all the way to JSON.stringify: ["listing_title","brand"] reads as
// "Listing Title, Brand" instead of a literal raw array. A genuinely nested
// object (rating_distribution_consistency's uncertaintyModel, satisfaction's
// bucketShares) has no such generic humanization and stays JSON — that's
// this component's deepest, most technical layer, one click behind "Show
// details" already, not the default view.
function formatScalar(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) {
    if (value.length === 0) return "—";
    return value.map((v) => (typeof v === "string" ? humanizeToken(v) : formatScalar(v))).join(", ");
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function humanizeToken(token: string): string {
  if (!/^[a-z0-9_]+$/.test(token)) return token; // not a snake_case-looking token — leave as-is (e.g. a real title/name)
  return token
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function CategoryRankCardContent({ value, locale }: { value: Record<string, unknown> | null; locale: Locale }) {
  const rank = typeof value?.rank === "number" ? value.rank : null;
  const category = typeof value?.category === "string" ? value.category : null;
  const ranks = Array.isArray(value?.ranks)
    ? (value.ranks as { category: string; rank: number }[]).filter(
        (r) => typeof r === "object" && r !== null && typeof r.rank === "number" && typeof r.category === "string"
      )
    : [];

  const otherRanks = ranks.filter((r) => r.category !== category || r.rank !== rank);

  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-base font-semibold text-emerald-400">
          {rank !== null ? `#${formatInteger(locale, rank)}` : "—"}
        </span>
        {category && (
          <span className="max-w-[180px] truncate text-xs font-medium text-zinc-300" title={category}>
            ({category})
          </span>
        )}
      </div>

      {otherRanks.length > 0 && (
        <details className="text-xs text-zinc-400">
          <summary className="cursor-pointer text-[11px] text-zinc-500 hover:text-zinc-300">
            {t(locale, "metric.bsr.otherRanks", { count: otherRanks.length })}
          </summary>
          <ul className="mt-1.5 space-y-1 rounded bg-zinc-950/40 p-1.5">
            {otherRanks.map((r, idx) => (
              <li key={idx} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-zinc-400" title={r.category}>
                  {r.category}
                </span>
                <span className="font-mono text-zinc-300">#{formatInteger(locale, r.rank)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-[11px] leading-tight text-zinc-500">
        {t(locale, "metric.bsr.methodologyNote")}
      </p>
    </div>
  );
}
