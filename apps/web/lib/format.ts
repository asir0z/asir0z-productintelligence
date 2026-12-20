export function formatReportDate(isoDate: string): string {
  return new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(isoDate));
}

export function scoreLabel(score: number): string {
  if (score >= 85) return "Güçlü";
  if (score >= 70) return "İyi";
  if (score >= 55) return "Orta";
  return "Dikkat Gerekli";
}

export function scoreTone(score: number): "strong" | "good" | "moderate" | "weak" {
  if (score >= 85) return "strong";
  if (score >= 70) return "good";
  if (score >= 55) return "moderate";
  return "weak";
}
