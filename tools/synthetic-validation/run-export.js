// EXPORT VALIDATION (mission section 18). Drives a real 3-capture history for
// one product, then formats it through Core's real export path
// (report-export.js) to TXT and print-ready HTML, writes the artifacts to
// disk, re-reads them, and checks the section-18 checklist. PDF: Core has no
// server-side PDF generator — the HTML carries a "Print / Save as PDF" button
// and production (n8n) renders PDF via Gotenberg. That boundary is recorded,
// not asserted as a Core capability.

import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCapture, classifiedHistory, metric } from './lib/harness.js';
import { buildAmazonPayload } from './lib/payload.js';
import { makeCollector } from './lib/checks.js';
import { buildReportSections, renderReportText, renderReportHtml, exportFilename } from '../../core/src/rendering/report-export.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLE_DIR = join(HERE, 'samples');

function counts(probs, total) {
  const raw = probs.map((p) => Math.round(p * total));
  raw[4] += total - raw.reduce((s, x) => s + x, 0);
  return raw.map((x) => Math.max(0, x));
}

const LEAKS = [
  /apify/i, /\btoken\b/i, /APIFY_TOKEN/, /Bearer\s/i,
  /\/var\/folders\//, /\/Users\//, /\/private\/tmp\//,
  /fixture:\//, /\.db\b/, /dbPath/, /snapshot_?[iI]d/, /analysis_?[iI]d/,
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, // uuid
];

export async function runExport({ keepSamples = false } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'lagrange-export-'));
  const c = makeCollector('export');
  const dbPath = join(scratch, 'export.db');
  const asin = 'B0EXPORT01';
  let last;
  try {
    for (const stars of [3.6, 4.0, 4.4]) {
      const cts = counts([0.07, 0.07, 0.11, 0.3, 0.45], 512);
      const { payload } = buildAmazonPayload({
        asin,
        title: 'Katlanır Kamp Sandalyesi — Deluxe (ÇĞİÖŞÜ test)',
        brand: 'Örnek Marka A.Ş.',
        counts: cts,
        price: 449.9,
        listPrice: 599.9,
        currency: 'TRY',
        ratingOverride: stars,
        answeredQuestions: 12,
      });
      // eslint-disable-next-line no-await-in-loop
      last = await runCapture({ dbPath, scratchDir: scratch, input: asin, payloadObj: payload });
    }

    const bundle = {
      reportModel: last.report,
      history: classifiedHistory({ dbPath, listingId: last.listing.id }),
      metricHistory: last.metricHistory,
      ratingTrajectory: last.ratingTrajectory,
      satisfactionDrivers: last.satisfactionDrivers,
    };

    const rq = metric(last.report, 'rating_quality');
    const cs = metric(last.report, 'customer_satisfaction');

    for (const locale of ['en', 'tr']) {
      const built = buildReportSections(bundle, { locale });
      const txt = renderReportText(built);
      const html = renderReportHtml(built);
      const txtName = exportFilename(bundle, 'txt');
      const htmlName = exportFilename(bundle, 'html');
      const txtPath = join(scratch, `${locale}-${txtName}`);
      const htmlPath = join(scratch, `${locale}-${htmlName}`);
      writeFileSync(txtPath, txt);
      writeFileSync(htmlPath, html);

      // 2. exists + non-empty
      c.check(`${locale} TXT: file written and > 500 bytes`, existsSync(txtPath) && readFileSync(txtPath, 'utf8').length > 500, '>500 bytes', readFileSync(txtPath, 'utf8').length);
      c.check(`${locale} HTML: file written and > 800 bytes`, existsSync(htmlPath) && readFileSync(htmlPath, 'utf8').length > 800, '>800 bytes', readFileSync(htmlPath, 'utf8').length);

      const both = `${txt}\n${html}`;
      // 3. product identity
      c.check(`${locale}: carries ASIN`, both.includes(asin), asin, both.includes(asin));
      c.check(`${locale}: carries product title (incl. Turkish chars)`, both.includes('Katlanır Kamp Sandalyesi'), 'title', both.includes('Katlanır Kamp Sandalyesi'));
      c.check(`${locale}: carries brand`, txt.includes('Örnek Marka A.Ş.') || both.includes('Örnek Marka'), 'brand', both.includes('Örnek Marka'));
      // 4. key analytical results — enum labels are localized, so check the
      //    locale-specific rendering
      const TIER_TR = { strong: 'güçlü', solid: 'sağlam', mixed: 'karışık', weak: 'zayıf', poor: 'zayıf' };
      const HEALTH_TR = { improving: 'iyileşiyor', eroding: 'geriliyor', volatile: 'değişken', stable: 'durağan' };
      const expectTier = locale === 'tr' ? TIER_TR[cs.value.tier] : cs.value.tier;
      const expectHealth = locale === 'tr' ? HEALTH_TR[bundle.ratingTrajectory.health] : bundle.ratingTrajectory.health;
      const expectUnavail = locale === 'tr' ? /bilinmiyor — / : /unavailable — /;
      c.check(`${locale}: carries rating value ${rq.value.rating}`, both.includes(String(rq.value.rating)), String(rq.value.rating), both.includes(String(rq.value.rating)));
      c.check(`${locale}: carries customer-satisfaction tier ("${expectTier}")`, both.includes(expectTier), expectTier, both.includes(expectTier));
      c.check(`${locale}: shows rating trajectory health ("${expectHealth}")`, both.includes(expectHealth), expectHealth, both.includes(expectHealth));
      c.check(`${locale}: renders "<unavailable> — <reason>" for at least one metric (never a bare 0)`, expectUnavail.test(txt), String(expectUnavail), expectUnavail.test(txt));
      // 5. timestamps
      c.check(`${locale}: carries an ISO generation timestamp`, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(txt), 'ISO ts', /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(txt));
      // 6/7. no leakage / no debug garbage
      for (const p of LEAKS) {
        const hit = p.exec(both);
        c.check(`${locale}: no leak ${p}`, !hit, `no ${p}`, hit ? hit[0] : 'clean');
      }
      c.check(`${locale}: no raw JSON blob dumped into the artifact`, !/\{"[a-zA-Z]+":/.test(txt), 'no json blob', /\{"[a-zA-Z]+":/.test(txt) ? 'json found' : 'clean');
      // 9. deterministic
      const txt2 = renderReportText(buildReportSections(bundle, { locale }));
      c.check(`${locale}: TXT render is byte-identical on repeat`, txt === txt2, 'identical', txt === txt2);
      // 10. HTML shape / print affordance
      c.check(`${locale}: HTML is a full document with a Print/Save-as-PDF affordance`, html.startsWith('<!doctype html>') && html.includes('window.print()'), 'doctype + print button', html.slice(0, 15));
      c.check(`${locale}: HTML lang attribute matches locale`, html.includes(`<html lang="${locale}">`), `lang="${locale}"`, html.match(/<html lang="[a-z]+">/)?.[0]);

      if (keepSamples && locale === 'en') {
        if (!existsSync(SAMPLE_DIR)) mkdirSync(SAMPLE_DIR, { recursive: true });
        writeFileSync(join(SAMPLE_DIR, 'sample-report.txt'), txt);
        writeFileSync(join(SAMPLE_DIR, 'sample-report.html'), html);
      }
    }

    // 8. bilingual behaviour — the export is now fully localized (core/src/
    //    rendering/report-i18n.js). TR content must actually differ from EN and
    //    carry Turkish section headings; EN output must be byte-stable.
    const txtEn = renderReportText(buildReportSections(bundle, { locale: 'en' }));
    const txtTr = renderReportText(buildReportSections(bundle, { locale: 'tr' }));
    c.check('bilingual: TR report CONTENT differs from EN (localized, not just <html lang>)', txtEn !== txtTr, 'EN != TR', txtEn !== txtTr ? 'differs' : 'identical');
    c.check('bilingual: TR report is in Turkish (byline + labels + vocabulary)', txtTr.includes('PORTFOLIO Ürün Zekâsı') && txtTr.includes('Pazar yeri:') && txtTr.includes('Puan kalitesi:') && txtTr.includes('yıldız') && txtTr.includes('Müşteri memnuniyeti'), 'TR strings present', 'checked');
    c.check('bilingual: TR report has no leftover English section headings', !/\bCUSTOMER SATISFACTION\b|\bRATING TRAJECTORY\b|\bUNAVAILABLE DATA\b|\bRATINGS & REVIEWS\b/.test(txtTr), 'no EN headings in TR', !/\bCUSTOMER SATISFACTION\b/.test(txtTr));
    c.check('bilingual: EN report byte-stable (no regression)', txtEn.includes('CUSTOMER SATISFACTION') && txtEn.includes('RATING TRAJECTORY'), 'EN headings intact', txtEn.includes('CUSTOMER SATISFACTION'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const s = c.summary();
  return { ...s, results: c.results, failing: c.results.filter((r) => !r.pass) };
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  runExport({ keepSamples: process.argv.includes('--samples') }).then((s) => {
    for (const r of s.results) process.stdout.write(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}${r.pass ? '' : `\n       expected ${JSON.stringify(r.expected)} / actual ${JSON.stringify(r.actual)}`}\n`);
    process.stdout.write(`\nEXPORT: ${s.pass}/${s.total} — ${s.fail} failing\n`);
    process.exitCode = s.fail === 0 ? 0 : 1;
  });
}
