import { requirePageUser, STAFF } from "@/lib/auth/dal";
import { Header } from "@/components/Header";
import { ReportForm } from "@/components/ReportForm";
import { RecentReports } from "@/components/RecentReports";

// This is the ORIGINAL apps/web homepage, moved here unchanged (Lagrange
// mission, 2026-09-05). It targets the legacy n8n webhook contract
// (score/pdf_url) via NEXT_PUBLIC_REPORT_API_URL and falls back to
// lib/mock-data.ts when that URL is unset — see isMockMode() in
// lib/report-api.ts, surfaced here as the "Demo modu" pill. It is NOT
// connected to core/ and does not reflect current Product Intelligence
// capabilities; kept only as a reference to the pre-Lagrange n8n demo.
// Staff only: it can trigger the legacy n8n report workflow.
export default async function LegacyDemo() {
  await requirePageUser(STAFF, "/legacy-demo");
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8 max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">
            Amazon Ürün Analizi (legacy n8n demo)
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Müşteri yorumlarından stratejik içgörü üretin
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
            Ürün bağlantısını girin; yorum analizi, sağlık skoru ve yönetici
            PDF raporu otomatik olarak hazırlansın.
          </p>
        </div>

        <div className="space-y-10">
          <ReportForm />
          <RecentReports />
        </div>
      </main>

      <footer className="mt-auto border-t border-zinc-800 px-4 py-5 sm:px-6">
        <p className="mx-auto max-w-5xl text-xs text-zinc-600">
          Portfolio Product Intelligence — n8n ve Gotenberg ile desteklenmektedir.
        </p>
      </footer>
    </>
  );
}
