// Invoked by run-workflow-browser.js against disposable, zero-spend services.
import assert from 'node:assert/strict';
import { consolePage } from './session.js';
const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ headless: true });
try {
    const page = await consolePage(browser);
    let decisions = 0;
    page.on('request', r => { if (r.url().endsWith('/api/pi-core/decision'))
        decisions++; });
    await page.goto(process.env.LAGRANGE_BROWSER_WEB_URL);
    await page.getByRole('tab').nth(1).click();
    await page.getByRole('button', { name: 'Run this capture', exact: true }).click();
    await page.locator('section').filter({ has: page.getByRole('heading', { name: "Lagrange's assessment (demo)", exact: true }) }).getByText('Why? View', { exact: false }).first().waitFor();
    const before = decisions;
    const unexpected = page.waitForRequest(r => r.url().endsWith('/api/pi-core/decision'), { timeout: 1500 }).catch(() => null);
    await page.getByRole('radio').last().check();
    const req = await unexpected;
    console.log(JSON.stringify({ before, after: decisions, unexpectedDecisionForUnanalyzedSelection: req?.postDataJSON()?.asin ?? null }));
    assert.equal(decisions, before, 'changing a selector must not rerun decision for a product different from the displayed report');
}
finally {
    await browser.close();
}
