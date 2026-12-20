// Invoked by run-workflow-browser.js against disposable, zero-spend services.
import assert from 'node:assert/strict';
import { consoleContext } from './session.js';
const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ headless: true });
try {
    for (const locale of ['en', 'tr']) {
        const context = await consoleContext(browser);
        await context.addInitScript(l => localStorage.setItem('lagrange:locale', l), locale);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        const decisions = [];
        // Controlled fixture-backed transport for the main product only; never
        // represents this as a real marketplace capture. Competitor failures use
        // the actual no-acquisition Core path with APIFY_TOKEN absent.
        await page.route('**/api/pi-core/history', async (route) => {
            const body = route.request().postDataJSON();
            assert.equal(body.fixtureKey, undefined);
            const r = await context.request.post(`${process.env.LAGRANGE_BROWSER_CORE_URL}/v1/amazon/history`, { data: { ...body, fixtureKey: 'capture_1' } });
            await route.fulfill({ response: r });
        });
        await page.route('**/api/pi-core/decision', async (route) => {
            const body = route.request().postDataJSON();
            assert.equal(body.fixtureKey, undefined);
            decisions.push(body);
            const r = await context.request.post(`${process.env.LAGRANGE_BROWSER_CORE_URL}/v1/amazon/decision`, { data: { ...body, fixtureKey: 'capture_1', competitorFixtureKeys: (body.competitorInputs ?? []).map(x => x === 'B0COMPETE1' ? 'competitor_mug' : null) } });
            await route.fulfill({ response: r });
        });
        await page.goto(process.env.LAGRANGE_BROWSER_WEB_URL);
        await page.locator('#real-input').fill('B0FIXTURE1');
        await page.getByRole('button', { name: locale === 'en' ? 'Analyze' : 'Analiz et', exact: true }).click();
        const why = locale === 'en' ? 'Why? View' : 'Neye dayanıyor?';
        const assessment = page.locator('section').filter({ has: page.getByRole('heading', { name: locale === 'en' ? "Lagrange's assessment" : "Lagrange'ın değerlendirmesi", exact: true }) });
        await assessment.locator('summary').filter({ hasText: why }).first().waitFor();
        const before = decisions.length;
        const unexpected = page.waitForRequest(r => r.url().endsWith('/api/pi-core/decision'), { timeout: 1200 }).catch(() => null);
        await page.locator('#real-input').fill('B0COMPETE1');
        assert.equal(await unexpected, null);
        assert.equal(decisions.length, before);
        await page.locator('#competitor-input').fill('https://amazon.com/dp/B0FIXTURE1\nB0MISSING1\nbogus\nB0COMPETE1');
        await page.getByRole('button', { name: locale === 'en' ? 'Compare with competitors' : 'Rakiplerle karşılaştır', exact: true }).click();
        await assessment.getByText(locale === 'en' ? 'This is the same product' : 'Bu ürün, ana ürünle', { exact: false }).waitFor();
        assert.equal(decisions.at(-1).input, 'B0FIXTURE1');
        const body = await assessment.innerText();
        assert.ok(body.includes(locale === 'en' ? 'No marketplace capture' : 'Henüz pazaryeri kaydı yok'));
        assert.ok(body.includes(locale === 'en' ? '10-character ASIN' : '10 karakterli ASIN'));
        assert.ok(!body.includes('NO_REUSABLE_CAPTURE'));
        assert.ok(!body.includes('Input is neither'));
        assert.ok(!body.includes('same listing'));
        assert.deepEqual(errors, []);
        console.log(`${locale}: editing next product leaves current report/decision bound; multiple competitors, self rejection, invalid input and no-capture localized; raw errors collapsed`);
        await context.close();
    }
}
finally {
    await browser.close();
}
