import type { Metadata } from "next";
import { ConsoleHeader } from "@/components/auth/ConsoleHeader";
import { LagrangeConsole } from "@/components/lagrange/LagrangeConsole";
import { requirePageUser, STAFF } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Konsol — Lagrange", robots: { index: false } };

// The existing Lagrange console, moved from "/" (unchanged component). Staff
// only; the Core calls it makes go through /api/pi-core/*, which enforce the
// same roles server-side.
export default async function ConsolePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser(STAFF, "/console");
  const forbidden = (await searchParams).yetki === "yok";
  return (
    <>
      <ConsoleHeader user={user} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {forbidden ? (
          <p role="alert" className="mb-6 border-l-4 border-amber-500 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
            Bu sayfa için yetkiniz yok.
          </p>
        ) : null}
        <LagrangeConsole />
      </main>
      <footer className="mt-auto border-t border-zinc-800 px-4 py-5 sm:px-6">
        <p className="mx-auto max-w-5xl text-xs text-zinc-600">Lagrange — Product Intelligence by PORTFOLIO.</p>
      </footer>
    </>
  );
}
