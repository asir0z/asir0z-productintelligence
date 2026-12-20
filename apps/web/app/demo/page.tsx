import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site/SiteHeader";
import { readDemoReport } from "@/lib/demo-report";
import { ACCESS_REQUEST_MAILTO, DEMO_REPORT_PATH } from "@/lib/site";

export const metadata: Metadata = {
  title: "Sentetik demo — Lagrange",
  description: "Uydurma fixture verisiyle üretilmiş, salt-okunur Lagrange demo raporu.",
};
export const dynamic = "force-dynamic";

const SCENARIOS = [
  { name: "A · Güçlü rakip", body: "Ambalaj şikâyeti ve rakibin memnuniyette önde olması: ZAYIFLIK. El yapımı görünüm övgüsü: FIRSAT." },
  { name: "B · Zayıf rakip", body: "Aynı ürün, daha zayıf (sentetik) bir rakip: aynı övgü bu kez AVANTAJ olur." },
  { name: "C · Satıcı verisi", body: "Sentetik satış ve trafik raporu eklenince ölçülen 5 yeni metrik, bilinmeyen 8 metrik ve daralan bilgi eksikleri." },
];

export default async function DemoPage() {
  const available = (await readDemoReport()) !== null;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-16 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight text-white">Sentetik demo raporu</h1>
        <p className="mt-4 border-l-4 border-red-700 bg-red-950/40 px-4 py-3 text-sm font-medium text-red-200">
          DEMO / SYNTHETIC: bu rapordaki ürün, rakip, yorum ve satıcı verilerinin tamamı uydurma fixture verisidir. Gerçek bir satıcının satış, trafik veya kârlılık verisi değildir; canlı Amazon bağlantısı kullanılmamıştır.
        </p>
        <p className="mt-6 text-sm leading-relaxed text-zinc-400">
          Rapor, Lagrange karar motorunun çevrimdışı çalıştırılmasıyla üretilmiş statik bir sayfadır. Herhangi bir hesaba, canlı servise veya kişisel veriye erişmez.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          {SCENARIOS.map((s) => (
            <div key={s.name} className="border border-zinc-800 p-5">
              <h2 className="text-sm font-semibold text-white">{s.name}</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{s.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 flex flex-wrap gap-3">
          {available ? (
            <a href={DEMO_REPORT_PATH} target="_blank" rel="noopener noreferrer" className="bg-white px-5 py-3 text-sm font-medium text-zinc-950 hover:bg-zinc-200">
              Demo raporunu aç (yeni sekme)
            </a>
          ) : (
            <p className="border border-zinc-700 px-4 py-3 text-sm text-zinc-400">Demo raporu bu kurulumda henüz üretilmemiş.</p>
          )}
          <a href={ACCESS_REQUEST_MAILTO} className="border border-zinc-600 px-5 py-3 text-sm font-medium text-zinc-100 hover:border-zinc-400">Erişim talep et</a>
          <Link href="/" className="px-5 py-3 text-sm text-zinc-400 hover:text-white">← Ana sayfa</Link>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
