import assert from 'node:assert/strict';
import { consoleContext } from './session.js';
const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  for (const locale of ['en', 'tr']) {
    const context = await consoleContext(browser);
    await context.addInitScript(l => localStorage.setItem('lagrange:locale', l), locale);
    const page = await context.newPage();
    let analyses = 0;
    page.on('request', request => { if (/\/api\/pi-core\/(history|decision)$/.test(request.url())) analyses++; });
    await page.goto(process.env.LAGRANGE_BROWSER_WEB_URL);
    await page.getByRole('tab').nth(1).click();
    const runName = locale === 'en' ? 'Run this capture' : 'Bu kaydı çalıştır';
    const why = locale === 'en' ? 'Why? View' : 'Neye dayanıyor?';
    await page.getByRole('button', { name: runName, exact: true }).click();
    const assessment = page.locator('section').filter({ has: page.getByRole('heading', { name: locale === 'en' ? "Lagrange's assessment (demo)" : "Lagrange'ın değerlendirmesi (demo)", exact: true }) });
    await assessment.locator('summary').filter({ hasText: why }).first().waitFor();
    await page.getByRole('radio').nth(1).check();
    await page.getByRole('button', { name: runName, exact: true }).click();
    await assessment.locator('summary').filter({ hasText: why }).first().waitFor();
    const changes = page.locator('section').filter({ has: page.getByRole('heading', { name: locale === 'en' ? 'What changed' : 'Neler değişti', exact: true }) });
    const price = changes.locator('li').filter({ hasText: locale === 'en' ? 'Price observation:' : 'Fiyat gözlemi:' });
    await price.locator('summary').first().click();
    const before = analyses;
    const sideDetails = price.locator('summary').filter({ hasText: why });
    assert.equal(await sideDetails.count(), 2);
    for (let index = 0; index < 2; index++) {
      await sideDetails.nth(index).click();
      const side = sideDetails.nth(index).locator('..');
      await side.getByRole('button').first().click();
      await side.getByText(locale === 'en' ? 'Observed value' : 'Gözlemlenen değer', { exact: true }).waitFor();
      assert.ok((await side.innerText()).includes(index === 0 ? '34.9' : '37.9'));
    }
    assert.equal(analyses, before, 'resolving temporal evidence must never create analysis');
    await assessment.getByRole('checkbox').last().check();
    await assessment.getByRole('button', { name: locale === 'en' ? 'Compare with competitor' : 'Rakiple karşılaştır', exact: true }).click();
    const productSources = assessment.locator('summary').filter({ hasText: locale === 'en' ? 'Inspect sources by product' : 'Ürünlerin kaynaklarını incele' }).first();
    await productSources.click();
    const products = productSources.locator('..');
    assert.ok((await products.innerText()).includes('Demo Handmade Ceramic Mug'));
    assert.ok((await products.innerText()).includes('Demo Mass-Market Ceramic Mug'));
    const productDetails = products.locator('summary').filter({ hasText: why });
    assert.equal(await productDetails.count(), 2);
    const comparisonReads = analyses;
    for (let index = 0; index < 2; index++) {
      await productDetails.nth(index).click();
      const source = productDetails.nth(index).locator('..');
      await source.getByRole('button').first().click();
      await source.getByText(locale === 'en' ? 'Observed value' : 'Gözlemlenen değer', { exact: true }).waitFor();
    }
    assert.equal(analyses, comparisonReads);
    console.log(`${locale}: temporal baseline/current sources and competitor sources resolve separately without analysis requests`);
    await context.close();
  }
} finally { await browser.close(); }
