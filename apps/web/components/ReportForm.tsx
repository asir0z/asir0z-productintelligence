"use client";

import { useId, useState } from "react";
import { generateReport, isMockMode } from "@/lib/report-api";
import { parseAmazonInput } from "@/lib/validation";
import type { ReportResponse, ReportStatus } from "@/types/report";
import { ReportResultCard } from "@/components/ReportResultCard";

export function ReportForm() {
  const inputId = useId();
  const errorId = useId();
  const [inputValue, setInputValue] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [status, setStatus] = useState<ReportStatus>("idle");
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const parsed = parseAmazonInput(inputValue);

    if (parsed.error) {
      setValidationError(parsed.error);
      setStatus("error");
      setReport(null);
      setApiError(null);
      return;
    }

    setValidationError(null);
    setApiError(null);
    setReport(null);
    setStatus("loading");

    const result = await generateReport({
      amazon_url: parsed.amazon_url,
      asin: parsed.asin,
    });

    if (!result.success) {
      setStatus("error");
      setApiError(result.error ?? "Rapor oluşturulamadı.");
      return;
    }

    setReport(result);
    setStatus("success");
  }

  const isLoading = status === "loading";
  const hasValidationError = Boolean(validationError);
  const describedBy = hasValidationError ? errorId : undefined;

  return (
    <section aria-labelledby="report-form-heading" className="space-y-5">
      <div>
        <h2
          id="report-form-heading"
          className="text-base font-semibold text-white sm:text-lg"
        >
          Yeni Rapor Oluştur
        </h2>
        <p className="mt-1 text-sm text-zinc-400">
          Amazon ürün bağlantısı veya ASIN girerek müşteri yorumları analiz
          raporunu oluşturun.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5"
      >
        <div>
          <label
            htmlFor={inputId}
            className="block text-sm font-medium text-zinc-200"
          >
            Amazon URL veya ASIN
          </label>
          <input
            id={inputId}
            name="amazonInput"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://www.amazon.com/dp/B0SAMPLE01 veya B0SAMPLE01"
            value={inputValue}
            onChange={(event) => {
              setInputValue(event.target.value);
              if (validationError) {
                setValidationError(null);
                if (status === "error") setStatus("idle");
              }
            }}
            aria-invalid={hasValidationError}
            aria-describedby={describedBy}
            disabled={isLoading}
            className="mt-2 block w-full border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white placeholder:text-zinc-600 focus-visible:border-zinc-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500 disabled:cursor-not-allowed disabled:opacity-60"
          />
          {hasValidationError && (
            <p
              id={errorId}
              role="alert"
              className="mt-2 text-sm text-rose-400"
            >
              {validationError}
            </p>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            type="submit"
            disabled={isLoading}
            className="inline-flex items-center justify-center border border-white bg-white px-4 py-2.5 text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoading ? "Rapor Hazırlanıyor…" : "Rapor Oluştur"}
          </button>
          {isMockMode() && (
            <p className="text-xs text-zinc-500">
              API yapılandırılmadı — demo verisi kullanılıyor.
            </p>
          )}
        </div>
      </form>

      {isLoading && (
        <div
          role="status"
          aria-live="polite"
          className="border border-zinc-200 bg-white p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 inline-block h-4 w-4 animate-spin border-2 border-zinc-300 border-t-zinc-900"
            />
            <div>
              <p className="text-sm font-medium text-zinc-900">
                Rapor hazırlanıyor
              </p>
              <p className="mt-1 text-sm text-zinc-600">
                Ürün yorumları analiz ediliyor ve PDF raporu oluşturuluyor.
                Bu işlem birkaç dakika sürebilir.
              </p>
            </div>
          </div>
        </div>
      )}

      {apiError && status === "error" && !hasValidationError && (
        <div
          role="alert"
          className="border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {apiError}
        </div>
      )}

      {report && status === "success" && <ReportResultCard report={report} />}
    </section>
  );
}
