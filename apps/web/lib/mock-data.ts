import type { RecentReport, ReportRequest, ReportResponse } from "@/types/report";

/** Local static demo PDF served from apps/web/public (mock mode only). */
export const DEMO_PDF_URL = "/demo-product-intelligence-report.pdf";

export const MOCK_RECENT_REPORTS: RecentReport[] = [
  {
    id: "rpt-001",
    asin: "B0SAMPLE01",
    product_name: "Premium Deri Tabanlık — Konfor ve Destek",
    score: 82,
    created_at: "2026-07-18T14:22:00+03:00",
    pdf_url: DEMO_PDF_URL,
  },
  {
    id: "rpt-002",
    asin: "B0SAMPLE04",
    product_name: "Echo Dot (4. Nesil) Akıllı Hoparlör",
    score: 76,
    created_at: "2026-07-17T09:45:00+03:00",
    pdf_url: DEMO_PDF_URL,
  },
  {
    id: "rpt-003",
    asin: "B0SAMPLE05",
    product_name: "Anker 735 Charger (GaNPrime 65W)",
    score: 91,
    created_at: "2026-07-15T18:10:00+03:00",
    pdf_url: DEMO_PDF_URL,
  },
];

const MOCK_PRODUCTS: Record<string, Pick<ReportResponse, "product_name" | "score">> = {
  B0SAMPLE01: {
    product_name: "Premium Deri Tabanlık — Konfor ve Destek",
    score: 82,
  },
  B0SAMPLE04: {
    product_name: "Echo Dot (4. Nesil) Akıllı Hoparlör",
    score: 76,
  },
  B0SAMPLE05: {
    product_name: "Anker 735 Charger (GaNPrime 65W)",
    score: 91,
  },
};

export async function generateMockReport(
  request: ReportRequest,
): Promise<ReportResponse> {
  await new Promise((resolve) => setTimeout(resolve, 1800));

  const asin = request.asin?.toUpperCase();

  if (!asin) {
    return {
      success: false,
      asin: "",
      product_name: "",
      score: 0,
      pdf_url: "",
      error: "ASIN bulunamadı.",
    };
  }

  const product = MOCK_PRODUCTS[asin] ?? {
    product_name: `Amazon Ürün Analizi — ${asin}`,
    score: 68 + (asin.charCodeAt(3) % 25),
  };

  return {
    success: true,
    asin,
    product_name: product.product_name,
    score: product.score,
    pdf_url: DEMO_PDF_URL,
  };
}
