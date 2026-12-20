// The Lagrange console is staff-only. run-workflow-browser.js logs a throwaway
// owner in once and saves the session (Playwright storageState); every
// sub-test opens its context with it, so they all start on /console.
export function consoleContext(browser, options = {}) {
  return browser.newContext({ ...options, storageState: process.env.LAGRANGE_BROWSER_STORAGE });
}

export async function consolePage(browser, options = {}) {
  return (await consoleContext(browser, options)).newPage();
}
