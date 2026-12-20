import Link from "next/link";
import { logoutAction } from "@/lib/auth/actions";
import type { SessionUser } from "@/lib/auth/session";

export function ConsoleHeader({ user }: { user: SessionUser }) {
  return (
    <header className="border-b border-zinc-800 bg-zinc-950">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link href="/console" className="flex items-center gap-3">
          <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center border border-zinc-700 bg-zinc-900 text-sm font-semibold text-white">L</span>
          <span className="leading-tight">
            <span className="block text-base font-semibold tracking-tight text-white">Lagrange konsol</span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-500">Product Intelligence</span>
          </span>
        </Link>
        <nav aria-label="Konsol menüsü" className="flex flex-wrap items-center gap-2 text-sm">
          {user.role === "OWNER" ? (
            <Link href="/console/users" className="px-3 py-2 text-zinc-300 hover:text-white">Kullanıcılar</Link>
          ) : null}
          <Link href="/legacy-demo" className="px-3 py-2 text-zinc-500 hover:text-zinc-300">Legacy demo</Link>
          <span className="hidden border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 sm:inline">
            {user.email} · {user.role}
          </span>
          <form action={logoutAction}>
            <button type="submit" className="border border-zinc-700 px-3 py-1.5 text-zinc-200 hover:border-zinc-400">Çıkış yap</button>
          </form>
        </nav>
      </div>
    </header>
  );
}
