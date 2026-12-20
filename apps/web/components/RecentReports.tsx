import { MOCK_RECENT_REPORTS } from "@/lib/mock-data";
import { formatReportDate } from "@/lib/format";
import { ScoreDisplay } from "@/components/ScoreDisplay";
import { PdfDownloadLink } from "@/components/PdfDownloadLink";

export function RecentReports() {
  return (
    <section aria-labelledby="recent-reports-heading">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2
            id="recent-reports-heading"
            className="text-base font-semibold text-white sm:text-lg"
          >
            Son Raporlar
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            Daha önce oluşturulan analiz raporları.
          </p>
        </div>
        <span className="hidden text-xs text-zinc-500 sm:inline">
          {MOCK_RECENT_REPORTS.length} kayıt
        </span>
      </div>

      <ul className="divide-y divide-zinc-200 border border-zinc-200 bg-white">
        {MOCK_RECENT_REPORTS.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-zinc-900">
                {item.product_name}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                <span className="font-mono">{item.asin}</span>
                <span aria-hidden="true">·</span>
                <time dateTime={item.created_at}>
                  {formatReportDate(item.created_at)}
                </time>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <ScoreDisplay score={item.score} compact />
              <PdfDownloadLink
                pdfUrl={item.pdf_url}
                downloadName={`product-intelligence-${item.asin}.pdf`}
                label="PDF"
                className="border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:border-zinc-400 hover:bg-zinc-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
                disabledClassName="cursor-not-allowed border border-zinc-200 bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-400"
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
