// Language switching must re-render the same evidence, not create history.
import assert from 'node:assert/strict';
import { consolePage } from './session.js';
const { chromium } = await import(process.env.LAGRANGE_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  const page = await consolePage(browser);
  const analysisRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/\/api\/pi-core\/(history|decision)$/.test(request.url())) {
      analysisRequests.push(request.postDataJSON());
    }
  });
  await page.goto(process.env.LAGRANGE_BROWSER_WEB_URL);
  await page.getByRole('tab').nth(1).click();
  await page.getByRole('button', { name: 'Run this capture', exact: true }).click();
  const assessment = page.locator('section').filter({ has: page.getByRole('heading', { name: /assessment \(demo\)/i }) });
  await assessment.locator('summary').filter({ hasText: 'Why? View' }).first().waitFor();
  const requestCount = analysisRequests.length;
  const englishObservation = await assessment.locator('p').filter({ hasText: 'Recurring customer complaint' }).first().innerText();
  await page.getByRole('button', { name: /^tr$/i }).click();
  await page.getByText('Puan kalitesi', { exact: true }).first().waitFor();
  await page.getByText('Ürünü anlayın, ne yapacağınıza karar verin', { exact: true }).waitFor();
  const turkish = await page.locator('body').innerText();
  assert.ok(turkish.includes('Tekrarlayan müşteri şikayeti'));
  assert.ok(turkish.includes('Arrived with a cracked lid, packaging was too thin.'), 'source quotation must remain verbatim');
  assert.ok(!turkish.includes('metrics available'));
  assert.ok(!turkish.includes('Rating quality'));
  assert.equal(analysisRequests.length, requestCount);
  await page.getByRole('button', { name: /^en$/i }).click();
  await page.getByText('Rating quality', { exact: true }).first().waitFor();
  assert.equal(await assessment.locator('p').filter({ hasText: 'Recurring customer complaint' }).first().innerText(), englishObservation);
  assert.equal(analysisRequests.length, requestCount);
  assert.ok(analysisRequests.every(request => request.locale === 'en'));
  assert.deepEqual(errors, []);
  console.log('EN → TR → EN: identical analysis, no new requests, localized metrics/decision, original source quotes preserved');
} finally {
  await browser.close();
}
