export type ReportStatus = "idle" | "loading" | "success" | "error";

export interface ReportRequest {
  amazon_url?: string;
  asin?: string;
}

export interface ReportResponse {
  success: boolean;
  asin: string;
  product_name: string;
  score: number;
  pdf_url: string;
  error?: string;
}

export interface RecentReport {
  id: string;
  asin: string;
  product_name: string;
  score: number;
  created_at: string;
  pdf_url: string;
}
