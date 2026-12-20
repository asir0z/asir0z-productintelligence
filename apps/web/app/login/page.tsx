import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { SiteHeader } from "@/components/site/SiteHeader";
import { getCurrentUser } from "@/lib/auth/dal";
import { safeNextPath } from "@/lib/auth/request";
import { ACCESS_REQUEST_MAILTO } from "@/lib/site";

export const metadata: Metadata = { title: "Giriş — Lagrange", robots: { index: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : undefined);
  if (await getCurrentUser()) redirect(next);
  const loggedOut = params.cikis === "1";

  return (
    <>
      <SiteHeader />
      <main className="flex flex-1 items-start justify-center px-4 py-16 sm:py-24">
        <div className="w-full max-w-sm">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Giriş yap</h1>
          <p className="mt-2 text-sm text-zinc-400">Lagrange konsoluna yalnızca yetkili hesaplar erişebilir.</p>
          {loggedOut ? (
            <p className="mt-4 border-l-4 border-emerald-600 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">Oturum kapatıldı.</p>
          ) : null}
          <div className="mt-8">
            <LoginForm next={next} />
          </div>
          <div className="mt-8 border-t border-zinc-800 pt-6 text-sm text-zinc-400">
            Hesabınız yok mu? Açık kayıt yok;{" "}
            <a href={ACCESS_REQUEST_MAILTO} className="font-medium text-white underline underline-offset-4">Üye ol</a>{" "}
            bağlantısıyla erişim talep edin.
          </div>
          <p className="mt-4 text-xs text-zinc-600">
            <Link href="/" className="hover:text-zinc-400">← Ana sayfa</Link>
          </p>
        </div>
      </main>
    </>
  );
}
