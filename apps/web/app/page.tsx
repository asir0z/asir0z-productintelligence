import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site/SiteHeader";
import { ACCESS_REQUEST_MAILTO } from "@/lib/site";

// Public landing page. Every capability listed here exists in core/ today;
// what is not yet verified (live Amazon SP-API, revenue/returns/profit,
// THREAT decisions) is stated as such. No customer integration is implied.

const CAPABILITIES = [
  {
    title: "Ürün sayfası kanıtı",
    body: "Fiyat ve liste fiyatı, puan ve yıldız dağılımı, yorum hacmi, kategori sırası (BSR) kaydı ve yorumlardan çıkarılan müşteri temaları; her tema kaynak alıntılarıyla.",
  },
  {
    title: "Rakip karşılaştırması",
    body: "Her ölçüt için avantaj, dezavantaj, eşit veya karşılaştırılamaz sonucu. Her satır kendi sınırını da yazar: fiyat farkı tek başına daha iyi ürün demek değildir.",
  },
  {
    title: "Zaman içinde değişim",
    body: "Aynı ürünün ardışık kayıtları arasında puan, fiyat ve yorum değişimini izler; yeterli geçmiş yoksa bunu söyler.",
  },
  {
    title: "Satıcı verisi içe aktarma",
    body: "Satış, iade adedi ve mağaza hunisi verisi yerel JSON/CSV dosyasından içe aktarılabilir. Amazon SP-API Sales & Traffic bağlayıcısı geliştirildi; canlı hesapla doğrulaması henüz yapılmadı.",
  },
  {
    title: "Deterministik çekirdek",
    body: "Varsayılan olarak yapay zekâ modeli kullanılmaz: aynı kanıt aynı sonucu üretir. Bilinmeyen değer sıfır sayılmaz, bilinmiyor olarak kalır.",
  },
  {
    title: "Rapor dışa aktarma",
    body: "Analizler Türkçe veya İngilizce HTML/TXT rapor olarak dışa aktarılır; rapor yalnızca kaydedilmiş analizi biçimlendirir, yeni sonuç üretmez.",
  },
];

const STEPS = [
  { n: "01", title: "Kanıt", body: "Ürün sayfası kaydı ve varsa satıcı verisi, kaynağı ve zamanıyla saklanır." },
  { n: "02", title: "Metrik", body: "Kurallı hesaplamalar: memnuniyet payı, dağılım tutarlılığı, dönüşüm oranı… Eksik veri “bilinmiyor” olarak işaretlenir." },
  { n: "03", title: "Karşılaştırma", body: "Rakiple ölçüt ölçüt; farklar iş biriminde (ör. yüzde puan) ve sınırlarıyla." },
  { n: "04", title: "Karar", body: "Öncelik, güven ve kanıt yeterliliğiyle birlikte öneri; hangi bilginin eksik olduğu açıkça yazılır." },
  { n: "05", title: "Doğrulama", body: "Her karar, sonraki ölçümlerde hangi metrikle doğrulanacağını belirtir." },
];

const CLASSES = [
  { name: "FIRSAT", tone: "border-blue-500", body: "Olumlu bir müşteri sinyali; konumlandırmada kullanılabilir." },
  { name: "ZAYIFLIK", tone: "border-amber-500", body: "Tekrarlayan şikâyet; rakip aynı ölçütte öndeyse önceliği yükselir." },
  { name: "AVANTAJ", tone: "border-emerald-500", body: "Rakibe göre ölçülmüş bir üstünlük; korunması önerilir." },
  { name: "TEHDİT", tone: "border-zinc-600", body: "Sözleşmede tanımlı; mevcut kurallar henüz bu sınıfı üretmiyor." },
];

const LIMITS = [
  "Canlı Amazon SP-API bağlantısı henüz doğrulanmadı; satış ve trafik verisi şu an yalnızca içe aktarma ile gelir.",
  "Gelir, kârlılık ve iade oranı için doğrulanmış kaynak yok; bu değerler “bilinmiyor” olarak gösterilir.",
  "Nedensellik iddiası üretilmez: bir dönüşüm oranı, bir müşteri temasına atfedilmez.",
  "TEHDİT kararı ve BSR analizi henüz yok.",
];

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="border-b border-zinc-800 bg-[radial-gradient(ellipse_at_top,rgba(63,63,70,0.35),transparent_60%)]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <p className="inline-flex items-center gap-2 border border-zinc-700 px-3 py-1 text-xs font-medium uppercase tracking-[0.14em] text-zinc-400">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Kapalı beta
            </p>
            <h1 className="mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-white sm:text-5xl">
              Amazon ürünleriniz için kanıta bağlı kararlar
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
              Lagrange ürün sayfası verisini, müşteri yorumlarını ve rakiplerinizi analiz eder; her öneriyi dayandığı kanıta bağlar ve neyi henüz bilmediğini açıkça söyler.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/demo" className="bg-white px-5 py-3 text-sm font-medium text-zinc-950 hover:bg-zinc-200">
                Sentetik demoyu incele
              </Link>
              <a href={ACCESS_REQUEST_MAILTO} className="border border-zinc-600 px-5 py-3 text-sm font-medium text-zinc-100 hover:border-zinc-400">
                Erişim talep et
              </a>
              <Link href="/login" className="px-5 py-3 text-sm font-medium text-zinc-400 hover:text-white">
                Giriş yap →
              </Link>
            </div>
          </div>
        </section>

        <section id="yetenekler" className="scroll-mt-24 border-b border-zinc-800">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Bugün neyi analiz ediyor</h2>
            <p className="mt-3 max-w-2xl text-sm text-zinc-400 sm:text-base">Yalnızca çalışan yetenekler; geliştirilmekte olanlar ayrıca belirtilir.</p>
            <div className="mt-10 grid gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((c) => (
                <article key={c.title} className="bg-zinc-950 p-6">
                  <h3 className="text-base font-semibold text-white">{c.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">{c.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="karar" className="scroll-mt-24 border-b border-zinc-800">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Kanıt temelli karar mekanizması</h2>
            <p className="mt-3 max-w-2xl text-sm text-zinc-400 sm:text-base">
              Her karar zinciri izlenebilir: hangi kanıttan hangi metriğe, oradan hangi öneriye varıldığı ve önerinin nasıl doğrulanacağı.
            </p>
            <ol className="mt-10 grid gap-4 md:grid-cols-5">
              {STEPS.map((s) => (
                <li key={s.n} className="border border-zinc-800 p-5">
                  <span className="font-mono text-xs text-zinc-500">{s.n}</span>
                  <h3 className="mt-2 text-sm font-semibold text-white">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">{s.body}</p>
                </li>
              ))}
            </ol>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {CLASSES.map((c) => (
                <div key={c.name} className={`border-l-4 ${c.tone} bg-zinc-900/60 p-5`}>
                  <h3 className="text-sm font-semibold tracking-wide text-white">{c.name}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">{c.body}</p>
                </div>
              ))}
            </div>
            <p className="mt-6 text-sm text-zinc-500">
              Her kararda: öncelik, güven, kanıt yeterliliği (kısmi / yeterli), bilgi eksikleri ve “sonraki en iyi bilgi”.
            </p>
          </div>
        </section>

        <section id="demo" className="scroll-mt-24 border-b border-zinc-800">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-2">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Demo: üç senaryo, tek rapor</h2>
              <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
                Güçlü rakip karşısında zayıflık ve fırsat, zayıf rakip karşısında avantaj, satıcı verisi eklenince değişen ve değişmeyen her şey.
              </p>
              <p className="mt-4 border-l-4 border-red-700 bg-red-950/40 px-4 py-3 text-sm font-medium text-red-200">
                DEMO / SYNTHETIC: rapordaki bütün değerler uydurma fixture verisidir; gerçek bir satıcının satış, trafik veya kârlılık verisi değildir.
              </p>
              <Link href="/demo" className="mt-6 inline-block bg-white px-5 py-3 text-sm font-medium text-zinc-950 hover:bg-zinc-200">
                Demoyu aç
              </Link>
            </div>
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-zinc-500">Henüz yapamadıkları</h3>
              <ul className="mt-4 space-y-3">
                {LIMITS.map((l) => (
                  <li key={l} className="border border-zinc-800 p-4 text-sm leading-relaxed text-zinc-400">{l}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section>
          <div className="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6 sm:py-20">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Erişim davetle</h2>
            <p className="mx-auto mt-3 max-w-xl text-sm text-zinc-400 sm:text-base">
              Lagrange kapalı beta aşamasında; açık kayıt yok. Erişim için bize yazın.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <a href={ACCESS_REQUEST_MAILTO} className="bg-white px-5 py-3 text-sm font-medium text-zinc-950 hover:bg-zinc-200">Üye ol</a>
              <Link href="/login" className="border border-zinc-600 px-5 py-3 text-sm font-medium text-zinc-100 hover:border-zinc-400">Giriş yap</Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
