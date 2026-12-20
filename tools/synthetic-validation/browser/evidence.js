// Invoked by run-workflow-browser.js against disposable, zero-spend services.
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
        page.on('pageerror', e => errors.push(e.message));
        let reads = 0;
        page.on('request', r => { if (r.url().endsWith('/api/pi-core/evidence'))
            reads++; });
        await page.goto(process.env.LAGRANGE_BROWSER_WEB_URL);
        await page.getByRole('tab').nth(1).click();
        await page.getByRole('button', { name: locale === 'en' ? 'Run this capture' : 'Bu kaydı çalıştır', exact: true }).click();
        const section = page.locator('section').filter({ has: page.getByRole('heading', { name: locale === 'en' ? "Lagrange's assessment (demo)" : "Lagrange'ın değerlendirmesi (demo)", exact: true }) });
        const why = locale === 'en' ? 'Why? View' : 'Neye dayanıyor?';
        await section.locator('summary').filter({ hasText: why }).first().waitFor();
        assert.equal(reads, 0);
        const finding = page.locator('summary').filter({ hasText: why }).first();
        await finding.click();
        const disclosure = finding.locator('..');
        const source = disclosure.getByRole('button').first();
        await source.click();
        await disclosure.getByText(locale === 'en' ? 'Observed value' : 'Gözlemlenen değer', { exact: true }).waitFor();
        assert.equal(reads, 1);
        assert.ok((await disclosure.innerText()).includes('34.9'));
        assert.ok(!(await disclosure.innerText()).match(/[0-9a-f]{8}-[0-9a-f]{4}-/));
        await source.click();
        await source.click();
        assert.equal(reads, 1, 'reopening cached evidence must not fetch');
        const decision = section.locator('summary').filter({ hasText: why }).first();
        await decision.click();
        await decision.locator('..').getByRole('button').first().click();
        await decision.locator('..').getByText(locale === 'en' ? 'Observed value' : 'Gözlemlenen değer', { exact: true }).waitFor();
        const second = disclosure.getByRole('button').nth(1);
        await page.route('**/api/pi-core/evidence', route => route.abort());
        await second.click();
        await disclosure.getByRole('alert').waitFor();
        await page.unroute('**/api/pi-core/evidence');
        await second.click();
        await disclosure.locator('dd').filter({ hasText: '39.9' }).first().waitFor();
        assert.deepEqual(errors, []);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'mobile overflow');
        await page.screenshot({ path: `${process.env.LAGRANGE_BROWSER_ARTIFACTS}/evidence-${locale}.png`, fullPage: true });
        console.log(`${locale}: finding + decision evidence resolved, UUID hidden, cached reopen, network retry, no browser errors, mobile layout passed`);
        await context.close();
    }
}
finally {
    await browser.close();
}
