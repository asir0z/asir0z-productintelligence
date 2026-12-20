"use client";

import { useState } from "react";
import type { CoreEvidence } from "@/types/core";
import { fetchEvidence } from "@/lib/pi-core-client";
import { t, type Locale } from "@/lib/i18n";

// Resolve only the observations actually cited by the claim. Opening a
// disclosure reads persisted evidence; it never reruns an analysis.
export function EvidenceSources({ ids, locale }: { ids: string[]; locale: Locale }) {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return null;
  return (
    <details className="mt-1 text-xs text-zinc-400">
      <summary className="cursor-pointer underline decoration-dotted hover:text-zinc-200">
        {t(locale, "evidence.sources", { count: uniqueIds.length })}
      </summary>
      <ul className="mt-2 space-y-2">
        {uniqueIds.map((id, index) => <EvidenceRow key={id} id={id} index={index + 1} locale={locale} />)}
      </ul>
    </details>
  );
}

export function EvidenceRow({ id, index, locale }: { id: string; index: number; locale: Locale }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<
    { phase: "idle" | "loading" | "error" } | { phase: "loaded"; data: CoreEvidence }
  >({ phase: "idle" });

  async function toggle() {
    // aria-disabled (not disabled) while loading: a disabled button drops keyboard focus to <body>.
    if (state.phase === "loading") return;
    if (open && state.phase !== "error") { setOpen(false); return; }
    setOpen(true);
    if (state.phase === "loaded") return;
    setState({ phase: "loading" });
    try {
      const result = await fetchEvidence(id);
      setState(result.ok ? { phase: "loaded", data: result.data } : { phase: "error" });
    } catch {
      setState({ phase: "error" });
    }
  }

  const actionLabel = `${t(locale, "evidence.sourceNumber", { index })} — ${state.phase === "loading"
    ? t(locale, "evidence.loading")
    : open && state.phase === "loaded"
      ? t(locale, "evidence.hide")
      : t(locale, "evidence.view")}`;

  return (
    <li>
      <button type="button" onClick={toggle} aria-expanded={open} aria-label={actionLabel}
        aria-disabled={state.phase === "loading" || undefined}
        className="underline decoration-dotted hover:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 aria-disabled:cursor-wait">
        {actionLabel}
      </button>
      {open && state.phase === "error" && <p role="alert" className="mt-1 text-red-400">{t(locale, "evidence.error")}</p>}
      {open && state.phase === "loaded" && (
        <div className="mt-1 space-y-1 border-l border-zinc-700 pl-2">
          <dl className="space-y-1">
            <div><dt>{t(locale, "evidence.rawValue")}</dt><dd className="whitespace-pre-wrap break-words text-zinc-200">{state.data.rawValue ?? "—"}</dd></div>
            <div><dt>{t(locale, "evidence.capturedAt")}</dt><dd>{state.data.capturedAt}</dd></div>
            <div><dt>{t(locale, "evidence.confidence")}</dt><dd>{state.data.confidence ?? t(locale, "evidence.unspecified")}</dd></div>
          </dl>
          <p className="text-zinc-500">{t(locale, "evidence.limitation")}</p>
          <details className="text-zinc-500">
            <summary className="cursor-pointer">{t(locale, "evidence.technical")}</summary>
            <dl className="mt-1 break-words">
              <div><dt>{t(locale, "evidence.identifier")}</dt><dd className="font-mono">{id}</dd></div>
              <div><dt>{t(locale, "evidence.type")}</dt><dd>{state.data.evidenceType}</dd></div>
              <div><dt>{t(locale, "evidence.sourceType")}</dt><dd>{state.data.sourceType}</dd></div>
              <div><dt>{t(locale, "evidence.normalizedValue")}</dt><dd>{state.data.normalizedValue ?? "—"}</dd></div>
            </dl>
          </details>
        </div>
      )}
    </li>
  );
}
