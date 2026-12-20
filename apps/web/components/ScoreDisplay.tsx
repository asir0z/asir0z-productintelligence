import { scoreLabel, scoreTone } from "@/lib/format";

interface ScoreDisplayProps {
  score: number;
  compact?: boolean;
}

const toneStyles = {
  strong: "border-emerald-200 bg-emerald-50 text-emerald-800",
  good: "border-sky-200 bg-sky-50 text-sky-800",
  moderate: "border-amber-200 bg-amber-50 text-amber-800",
  weak: "border-rose-200 bg-rose-50 text-rose-800",
} as const;

export function ScoreDisplay({ score, compact = false }: ScoreDisplayProps) {
  const tone = scoreTone(score);
  const label = scoreLabel(score);

  if (compact) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-xs font-medium ${toneStyles[tone]}`}
      >
        <span>{score}/100</span>
        <span className="text-[10px] uppercase tracking-wide opacity-80">
          {label}
        </span>
      </span>
    );
  }

  return (
    <div
      className={`inline-flex flex-col border px-4 py-3 ${toneStyles[tone]}`}
      role="status"
      aria-label={`Ürün sağlık skoru: ${score} üzerinden 100, ${label}`}
    >
      <span className="text-xs font-medium uppercase tracking-[0.12em] opacity-80">
        Ürün Sağlık Skoru
      </span>
      <span className="mt-1 text-3xl font-semibold tabular-nums">{score}</span>
      <span className="mt-0.5 text-sm font-medium">{label}</span>
    </div>
  );
}
