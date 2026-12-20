// The Samplebrand demo (demo/samplebrand-demo.js) must stay runnable offline in one
// command, label itself DEMO / SYNTHETIC everywhere, keep the delivery
// contract at v1.0, put all three scenarios in one Turkish HTML report, and
// never touch the application database, a provider or a secret.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = join(dirname(fileURLToPath(import.meta.url)), '..');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// No key/token-like variable reaches the demo child process.
function keyFreeEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)S?$/i.test(key) || /^LAGRANGE_AMAZON_/.test(key)) delete env[key];
  }
  return env;
}

function runDemo() {
  const out = mkdtempSync(join(tmpdir(), 'pi-samplebrand-demo-test-'));
  const stdout = execFileSync(process.execPath, [join(CORE, 'demo', 'samplebrand-demo.js'), '--out', out], { cwd: CORE, env: keyFreeEnv(), encoding: 'utf8' });
  const read = (name) => readFileSync(join(out, name), 'utf8');
  return { out, stdout, read };
}

test('samplebrand demo: one offline command, synthetic-labelled outputs, v1.0 contracts, zero provider calls', () => {
  const { out, stdout, read } = runDemo();
  try {
    assert.match(stdout, /DEMO \/ SYNTHETIC/);
    for (const section of ['1. PAZAR ANALİZİ', '2. KARAR ZEKÂSI', '3. SATICI VERİSİ']) assert.ok(stdout.includes(section), section);
    assert.ok(!stdout.includes('"event":"pi.run"'), 'no server log noise');
    assert.ok(!stdout.includes('UYARI'), 'every engine sentence is mapped to Turkish');

    const contracts = ['contract-1-market.json', 'contract-2-versus-weaker.json', 'contract-3-seller-data.json'].map((n) => JSON.parse(read(n)));
    for (const c of contracts) assert.equal(c.schemaVersion, '1.0');
    const classes = new Set(contracts.flatMap((c) => [c.decisions.primaryDecision, ...c.decisions.alternatives].filter(Boolean).map((d) => d.classification)));
    assert.deepEqual([...classes].sort(), ['ADVANTAGE', 'OPPORTUNITY', 'WEAKNESS']);
    assert.match(stdout, /THREAT\s+sözleşmede tanımlı; mevcut kurallar henüz üretmiyor/);

    const [market, , seller] = contracts;
    assert.equal(market.quality.dataCompleteness, '15/17');
    assert.equal(seller.quality.dataCompleteness, '20/30');
    assert.equal(seller.execution.telemetry.acquisitionAttempted, 0);
    assert.equal(seller.execution.telemetry.modelAttempted, 0);
    assert.ok(seller.limitations.unavailableMetrics.includes('gross_revenue'), 'revenue stays unknown');
  } finally {
    try { rmSync(out, { recursive: true, force: true }); } catch {}
  }
  assert.ok(!existsSync(join(CORE, 'demo', 'demo.db')));
});

test('samplebrand demo HTML v3: all three scenarios + executive summary in one Turkish page, synthetic everywhere, no ids/secrets/paths', () => {
  const { out, read } = runDemo();
  try {
    const page = read('samplebrand-demo-report.tr.html');
    const section = (id) => {
      const start = page.indexOf(`<section id="${id}"`);
      assert.ok(start >= 0, `section ${id} present`);
      return page.slice(start, page.indexOf('</section>', start));
    };

    assert.match(page, /<title>DEMO \/ SYNTHETIC[^<]*<\/title>/);
    assert.match(page, /<html lang="tr">/);
    for (const id of ['yonetici-ozeti', 'senaryo-a', 'senaryo-b', 'senaryo-c', 'kapsam', 'sinirlar']) assert.ok(page.includes(`href="#${id}"`), `nav link ${id}`);

    // BSR is compared by the engine (comparison-v1:category_rank): one row per
    // comparison table, and no leftover "not analyzed" claim anywhere.
    for (const id of ['senaryo-a', 'senaryo-b']) {
      assert.equal(section(id).split('Kategori sıralaması (BSR)').length - 1, 1, `${id}: exactly one BSR row`);
      assert.match(section(id), /<td>Kategori sıralaması \(BSR\)<\/td><td>#128 · Mugs<\/td>/, `${id}: BSR reads as a rank`);
    }
    assert.doesNotMatch(page, /BSR \(kategori sırası\)|BSR analiz edilmiyor|henüz metrik veya karar girdisi değil/);

    // Executive summary, derived from the contracts only.
    const summary = section('yonetici-ozeti');
    assert.match(summary, /DEMO \/ SYNTHETIC/);
    assert.match(summary, /Yeni ölçülen 5 metrik \(sentetik örnek\)/);
    assert.match(summary, /bilinmeyen 8 metrik/);
    assert.match(summary, /kanıt yeterliliği: değişmedi/);
    assert.match(summary, /TEHDİT kararı: üretilmedi/);

    // Business language: share gaps in percentage points, no internal field names in visible text.
    const visible = page.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');
    assert.match(visible, /8 yüzde puan/, 'satisfied-share gap 0.08 -> 8 percentage points');
    assert.match(visible, /5 yüzde puan/, 'satisfied-share gap 0.05 -> 5 percentage points');
    assert.ok(!/\b0[.,]0[58]\b/.test(visible), 'no raw share gaps');
    assert.ok(!/evidenceStrength|customer_satisfaction|data_completeness/.test(visible), 'no internal field names');

    // Source quotes stay in the original language; Turkish is an explicitly labelled translation.
    assert.ok(page.includes('<q lang="en">Arrived with a cracked lid, packaging was too thin.</q>'));
    assert.match(page, /Türkçe açıklama \(çeviri\): Kapağı çatlak geldi/);

    // Print/PDF layout rules.
    assert.match(page, /thead\{display:table-header-group\}/);
    assert.match(page, /\.decision\{break-inside:avoid-page/);

    // Scenario A: WEAKNESS + OPPORTUNITY against the stronger competitor.
    const a = section('senaryo-a');
    assert.match(a, /DEMO \/ SYNTHETIC/);
    assert.match(a, /class="decision weakness"/);
    assert.match(a, /class="decision opportunity"/);
    // Scenario B: ADVANTAGE against the weaker synthetic competitor.
    const b = section('senaryo-b');
    assert.match(b, /DEMO \/ SYNTHETIC/);
    assert.match(b, /class="decision advantage"/);
    // Scenario C: seller data before/after, labelled synthetic, no unverified claims.
    const c = section('senaryo-c');
    assert.match(c, /DEMO \/ SYNTHETIC/);
    // 15/17 -> 20/30 (category_rank/BSR is a measured public metric): the denominator grew; shown as separate counts, never as an improved percentage.
    assert.match(c, /Ölçülen metrik<\/td><td>15<\/td><td>20<\/td><td>\+5<\/td>/);
    assert.match(c, /Uygulanabilir metrik \(payda\)<\/td><td>17<\/td><td>30<\/td><td>\+13<\/td>/);
    assert.match(c, /kapsam yüzdesi iyileşmesi ya da kötüleşmesi değildir/);
    assert.match(c, /Yeni ölçülen metrikler \(5\)/);
    assert.match(c, /Yeni uygulanabilir ama bilinmeyen \(8\)/);
    assert.match(c, /Satılan adet<\/td><td>Uygulanamaz \(satıcı verisi yok\)<\/td><td>120<\/td>/);
    assert.match(c, /Oturum<\/td><td>Uygulanamaz \(satıcı verisi yok\)<\/td><td>1\.500<\/td>/);
    assert.match(c, /%6,67/);
    assert.match(c, /yalnızca SENTETİK örnektir/);
    assert.match(c, /Daraldı \(hâlâ açık\)/);
    assert.match(c, /Açık kaldı/);
    for (const unknown of ['İade oranı: Bilinmiyor', 'Gelir: Bilinmiyor', 'Kârlılık: Bilinmiyor']) assert.ok(c.includes(unknown), unknown);

    assert.match(section('kapsam'), /TEHDİT <span class="muted">\(THREAT\)<\/span><\/td><td>Üretilmedi/);
    assert.match(section('sinirlar'), /DEMO \/ SYNTHETIC/);

    // Presentation hygiene.
    assert.ok(!UUID.test(page), 'no internal evidence ids');
    assert.ok(!page.includes('class="en"'), 'no untranslated engine sentence');
    assert.ok(!/AppData|[A-Za-z]:\\|\/tmp\/|\.db\b|sk-|api[_-]?key|token|secret|127\.0\.0\.1/i.test(page), 'no secrets, tokens or internal paths');
    assert.ok(!/<script/i.test(page), 'no script');
  } finally {
    try { rmSync(out, { recursive: true, force: true }); } catch {}
  }
});
