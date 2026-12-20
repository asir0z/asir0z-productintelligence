// Presentation checks reuse actual deterministic fixture responses and add
// controlled provider outcomes at the browser boundary. HTTP provider wiring
// and sanitization are exercised in core/test/server-intelligence.test.js.
import assert from 'node:assert/strict';
import { consoleContext } from './session.js';
const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  for (const locale of ['en', 'tr']) {
    const context = await consoleContext(browser, { viewport: { width: 390, height: 844 } });
    await context.addInitScript(l => localStorage.setItem('lagrange:locale', l), locale);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let outcome = 'success';
    let reports = 0;
    let reads = 0;
    page.on('request', request => { if (request.url().endsWith('/api/pi-core/evidence')) reads++; });
    await page.route('**/api/pi-core/history', async route => {
      reports++;
      const response = await route.fetch();
      const body = await response.json();
      const report = body.reportModel;
      report.sourceMetadata.intelligenceMode = outcome === 'failure' ? 'PROVIDER_UNAVAILABLE'
        : outcome === 'deterministic' ? 'DETERMINISTIC_ONLY' : 'PROVIDER_SYNTHESIS';
      report.sourceMetadata.intelligenceProvider = outcome === 'deterministic' ? 'null' : 'test-provider';
      report.intelligenceInsights = outcome === 'success' ? [{
        id: 'presentation-test', provider: 'test-provider', tier: 'INFERRED',
        summary: 'Provider interpretation <script>literal text</script>',
        relatedMetricKeys: [report.metrics.find(m => m.key === 'price_observation').key],
        relatedFindingIds: [report.findings[0].id],
        relatedThemeEvidenceIds: [report.customerThemes[0].evidenceId],
      }] : [];
      await route.fulfill({ response, json: body });
    });
    await page.goto(process.env.LAGRANGE_BROWSER_WEB_URL);
    await page.getByRole('tab').nth(1).click();
    const run = page.getByRole('button', { name: locale === 'en' ? 'Run this capture' : 'Bu kaydı çalıştır', exact: true });
    const section = page.getByRole('region', { name: locale === 'en' ? 'AI interpretation' : 'Yapay zekâ yorumu', exact: true });
    await run.click();
    await section.getByText('Provider interpretation <script>literal text</script>', { exact: true }).waitFor();
    assert.ok((await section.innerText()).includes('test-provider'));
    assert.equal(await section.locator('script').count(), 0);
    await section.locator('summary').first().click();
    const sources = section.locator('summary').filter({ hasText: locale === 'en' ? 'Why? View' : 'Neye dayanıyor?' });
    assert.equal(await sources.count(), 3, 'metric, finding, and theme citations are inspectable');
    assert.equal(reads, 0);
    await sources.first().click();
    await section.getByRole('button').first().click();
    await section.getByText(locale === 'en' ? 'Observed value' : 'Gözlemlenen değer', { exact: true }).waitFor();
    assert.equal(reads, 1);
    assert.ok((await section.innerText()).includes('34.9'));
    const beforeSwitch = reports;
    await page.getByRole('button', { name: locale === 'en' ? /^tr$/i : /^en$/i }).click();
    await page.getByRole('region', { name: locale === 'en' ? 'Yapay zekâ yorumu' : 'AI interpretation', exact: true }).waitFor();
    assert.equal(reports, beforeSwitch, 'switching locale never invokes analysis');
    await page.getByRole('button', { name: new RegExp(`^${locale}$`, 'i') }).click();
    for (outcome of ['failure', 'empty', 'deterministic']) {
      await run.click();
      await run.waitFor({ state: 'visible' });
      if (outcome === 'failure') {
        await section.getByRole('status').waitFor();
        assert.ok((await section.innerText()).includes(locale === 'en' ? 'Deterministic metrics and findings remain available' : 'Deterministik ölçütler ve bulgular kullanılabilir'));
      } else if (outcome === 'empty') {
        await section.getByText(locale === 'en' ? 'The provider returned no usable interpretations for this evidence.' : 'Sağlayıcı bu kanıtlar için kullanılabilir bir yorum döndürmedi.', { exact: true }).waitFor();
      } else {
        await section.waitFor({ state: 'detached' });
      }
      assert.ok(await page.getByText('Demo Handmade Ceramic Mug', { exact: true }).count());
    }
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    console.log(`${locale}: provider interpretation, all citation types, source resolution, locale reuse, failure/empty/default states passed`);
    await context.close();
  }
} finally { await browser.close(); }
