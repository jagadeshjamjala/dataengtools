// Shared e2e helpers for running the suite in Chromium, Firefox and WebKit.
import type { BrowserContext, Page } from '@playwright/test';

/** Network requests the page makes. WebKit also reports blob: URLs (data held in memory in this tab, such as a dropped
 *  file handed to a worker); they never leave the browser, so they are not counted. */
export const onRequest = (page: Page, f: (url: string) => void) =>
  page.on('request', (r) => { if (!r.url().startsWith('blob:')) f(r.url()); });

/** Lets a test read what the page copied. Chromium uses the real clipboard; Playwright can't grant clipboard access in
 *  Firefox or WebKit, so there writeText is recorded instead (shortcut: the real copy is only proven in Chromium). */
export async function allowClipboard(page: Page, context: BrowserContext, browserName: string) {
  if (browserName === 'chromium') return context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    let text = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => { text = s; }, readText: async () => text } });
  });
}
