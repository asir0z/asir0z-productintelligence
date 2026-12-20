"use client";

import { useEffect, useRef, useState } from "react";
import { exportReport } from "@/lib/pi-core-client";
import { t, type Locale } from "@/lib/i18n";
import type { CoreHistoryResponse } from "@/types/core";

// Export / share actions for a rendered report. Core owns the artifact
// bytes (report-export.js); this component only moves them into the
// browser. Nothing is uploaded anywhere.
//
// "Report" opens an in-page panel with the plain-text report and a Copy
// button — this works in ANY runtime, including a bare WKWebView with no
// download/window delegates. Download / Open / Share are offered on top for
// environments that support them (a normal browser, or a native shell that
// implements WKDownloadDelegate / WKUIDelegate / Web Share).
export function ReportActions({ report, decision, locale }: { report: CoreHistoryResponse; decision?: import("@/types/core").CoreDecisionResponse | null; locale: Locale; }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panelText, setPanelText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);

  // Select the whole report the moment the panel opens, so a plain Cmd/Ctrl+C
  // always works even where navigator.clipboard is unavailable (e.g. the
  // report is served over http, not a secure context).
  useEffect(() => {
    if (panelText === null || !preRef.current || typeof window === "undefined") return;
    const range = document.createRange();
    range.selectNodeContents(preRef.current);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [panelText]);

  function copyPanel() {
    if (panelText === null) return;
    const done = () => setCopied(true);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(panelText).then(done, () => execCopy(preRef.current, done, () => setError(t(locale, "report.copyUnavailable"))));
      return;
    }
    execCopy(preRef.current, done, () => setError(t(locale, "report.copyUnavailable")));
  }

  async function withExport(
    format: "txt" | "html",
    consume: (r: { blob: Blob; filename: string; text: string }) => void,
    onError?: () => void,
  ) {
    setBusy(true);
    setError(null);
    const bundle = decision ? { ...report, decision } : report;
    const res = await exportReport(bundle, format, locale);
    setBusy(false);
    if (!res.ok) {
      onError?.();
      setError(res.error);
      return;
    }
    consume(res);
  }

  // Reserve the tab while this trusted click is still on the stack. Waiting
  // until the export request finishes makes browsers treat window.open as an
  // unsolicited popup, which is especially brittle in a live demo. Core
  // returns print-ready HTML (not PDF bytes); its print button lets the user
  // choose Save as PDF without the UI claiming a file format it did not make.
  function openPrintView() {
    const preview = window.open("", "_blank");
    if (preview) {
      preview.document.title = t(locale, "report.preparing");
      preview.document.body.textContent = t(locale, "report.preparing");
    }

    void withExport(
      "html",
      (r) => openHtmlReport(r.blob, r.filename, preview),
      () => preview?.close(),
    );
  }

  return (
    <div className="mt-1 flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <ActionButton onClick={() => withExport("txt", (r) => { setCopied(false); setPanelText(r.text); })} disabled={busy}>
          {t(locale, "report.view")}
        </ActionButton>
        <ActionButton onClick={() => withExport("txt", (r) => triggerDownload(r.blob, r.filename))} disabled={busy}>
          {t(locale, "report.exportTxt")}
        </ActionButton>
        <ActionButton onClick={openPrintView} disabled={busy}>
          {t(locale, "report.printView")}
        </ActionButton>
        <ActionButton onClick={() => withExport("txt", (r) => shareFile(r, locale))} disabled={busy}>
          {t(locale, "report.share")}
        </ActionButton>
      </div>
      {error && <span className="text-xs text-red-400">{t(locale, "report.exportFailed")}: {error}</span>}

      {panelText !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col border border-zinc-700 bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                {t(locale, "report.title")}
              </span>
              <div className="flex gap-2">
                <ActionButton onClick={copyPanel} disabled={false}>
                  {copied ? t(locale, "report.copied") : t(locale, "report.copy")}
                </ActionButton>
                <ActionButton onClick={() => setPanelText(null)} disabled={false}>
                  {t(locale, "report.close")}
                </ActionButton>
              </div>
            </div>
            <pre
              ref={preRef}
              className="overflow-auto whitespace-pre-wrap px-4 py-3 font-mono text-xs leading-relaxed text-zinc-300 selection:bg-zinc-600"
            >
              {panelText}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function ActionButton({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

async function shareFile(r: { blob: Blob; filename: string }, locale: Locale) {
  const file = new File([r.blob], r.filename, { type: "text/plain" });
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  if (nav?.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: t(locale, "report.shareTitle") });
      return;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
    }
  }
  triggerDownload(r.blob, r.filename);
}

// Legacy copy path — works inside a WKWebView over plain http, where
// navigator.clipboard is blocked. Selects the node and asks the document to
// copy the current selection.
function execCopy(node: HTMLElement | null, onOk: () => void, onFail: () => void) {
  if (!node || typeof window === "undefined") return onFail();
  const range = document.createRange();
  range.selectNodeContents(node);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  try {
    if (document.execCommand("copy")) return onOk();
  } catch {
    /* fall through */
  }
  onFail();
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openHtmlReport(blob: Blob, filename: string, preview: Window | null) {
  const url = URL.createObjectURL(blob);
  if (preview && !preview.closed) {
    try {
      // Sever the opener before navigating the reserved window to the report.
      preview.opener = null;
      preview.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    } catch {
      // The user may close the reserved tab while the export is rendering.
      // Preserve the artifact through the download fallback below.
    }
  }

  // A blocked popup must not discard the artifact. Download the actual HTML
  // with its honest .html filename so it can still be opened and printed.
  URL.revokeObjectURL(url);
  triggerDownload(blob, filename);
}
