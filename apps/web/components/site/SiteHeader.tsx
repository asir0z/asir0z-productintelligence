import Link from "next/link";
import { ACCESS_REQUEST_MAILTO } from "@/lib/site";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link href="/" className="flex items-center gap-3" aria-label="Lagrange ana sayfa">
          <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center border border-zinc-700 bg-zinc-900 text-sm font-semibold text-white">
            L
          </span>
          <span className="leading-tight">
            <span className="block text-base font-semibold tracking-tight text-white">Lagrange</span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-500">Product Intelligence</span>
          </span>
        </Link>
        <nav aria-label="Ana menü" className="flex items-center gap-1 text-sm sm:gap-2">
          <Link href="/#yetenekler" className="hidden px-3 py-2 text-zinc-400 hover:text-white md:inline">Yetenekler</Link>
          <Link href="/#karar" className="hidden px-3 py-2 text-zinc-400 hover:text-white md:inline">Nasıl karar verir</Link>
          <Link href="/demo" className="hidden px-3 py-2 text-zinc-400 hover:text-white sm:inline">Demo</Link>
          <Link href="/login" className="px-3 py-2 text-zinc-200 hover:text-white">Giriş yap</Link>
          <a href={ACCESS_REQUEST_MAILTO} className="border border-white bg-white px-3 py-2 font-medium text-zinc-950 hover:bg-zinc-200">
            Üye ol
          </a>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-zinc-800 px-4 py-8 sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
        <p>Lagrange — Product Intelligence by PORTFOLIO.</p>
        <p>Kapalı beta · erişim davetle verilir.</p>
      </div>
    </footer>
  );
}
