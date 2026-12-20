import Link from "next/link";

export function LagrangeHeader() {
  return (
    <header className="border-b border-zinc-800 bg-zinc-950">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-5 sm:px-6">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center border border-zinc-700 bg-zinc-900 text-sm font-semibold tracking-tight text-white"
          >
            L
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">Lagrange</h1>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">
              Product Intelligence by PORTFOLIO
            </p>
          </div>
        </div>
        <Link
          href="/legacy-demo"
          className="border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
        >
          Legacy n8n demo →
        </Link>
      </div>
    </header>
  );
}
