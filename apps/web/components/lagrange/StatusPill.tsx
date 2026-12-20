const TONE_CLASSES: Record<"ok" | "warn" | "error" | "neutral", string> = {
  ok: "border-emerald-800 bg-emerald-950 text-emerald-300",
  warn: "border-amber-800 bg-amber-950 text-amber-300",
  error: "border-red-800 bg-red-950 text-red-300",
  neutral: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

export function StatusPill({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "error" | "neutral";
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs font-medium ${TONE_CLASSES[tone]}`}
    >
      {children}
    </span>
  );
}
