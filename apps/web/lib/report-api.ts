import { generateMockReport } from "@/lib/mock-data";
import type { ReportRequest, ReportResponse } from "@/types/report";

function getReportApiUrl(): string | undefined {
  const url = process.env.NEXT_PUBLIC_REPORT_API_URL?.trim();
  return url || undefined;
}

export function isMockMode(): boolean {
  return !getReportApiUrl();
}

export async function generateReport(
  request: ReportRequest,
): Promise<ReportResponse> {
  const apiUrl = getReportApiUrl();

  if (!apiUrl) {
    return generateMockReport(request);
  }

  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amazon_url: request.amazon_url ?? "",
        asin: request.asin ?? "",
      }),
    });

    const data = (await response.json()) as ReportResponse;

    if (!response.ok || !data.success) {
      return {
        success: false,
        asin: data.asin ?? request.asin ?? "",
        product_name: data.product_name ?? "",
        score: data.score ?? 0,
        pdf_url: data.pdf_url ?? "",
        error: data.error ?? "Rapor oluşturulamadı. Lütfen tekrar deneyin.",
      };
    }

    return data;
  } catch {
    return {
      success: false,
      asin: request.asin ?? "",
      product_name: "",
      score: 0,
      pdf_url: "",
      error: "API bağlantısı kurulamadı. Ağ ayarlarını kontrol edin.",
    };
  }
}
