import type { ReportResponse } from "@/types/report";
import { ScoreDisplay } from "@/components/ScoreDisplay";
import { PdfDownloadLink } from "@/components/PdfDownloadLink";

interface ReportResultCardProps {
  report: ReportResponse;
}

export function ReportResultCard({ report }: ReportResultCardProps) {
  const downloadName = report.asin
    ? `product-intelligence-${report.asin}.pdf`
    : "product-intelligence-report.pdf";

  return (
    <section
      aria-labelledby="report-result-heading"
      className="border border-zinc-200 bg-white p-5 sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-zinc-500">
            Rapor tamamlandı
          </p>
          <h2
            id="report-result-heading"
            className="mt-1 text-lg font-semibold leading-snug text-zinc-900 sm:text-xl"
          >
            {report.product_name}
          </h2>
          <dl className="mt-3 space-y-1 text-sm text-zinc-600">
            <div className="flex gap-2">
              <dt className="font-medium text-zinc-500">ASIN:</dt>
              <dd className="font-mono text-zinc-800">{report.asin}</dd>
            </div>
          </dl>
        </div>
        <ScoreDisplay score={report.score} />
      </div>

      <div className="mt-5 border-t border-zinc-100 pt-5">
        <PdfDownloadLink
          pdfUrl={report.pdf_url}
          downloadName={downloadName}
          label="PDF Raporunu İndir"
          className="inline-flex items-center justify-center border border-zinc-900 bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-zinc-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
          disabledClassName="inline-flex cursor-not-allowed items-center justify-center border border-zinc-200 bg-zinc-100 px-4 py-2.5 text-sm font-medium text-zinc-400"
        />
      </div>
    </section>
  );
}
