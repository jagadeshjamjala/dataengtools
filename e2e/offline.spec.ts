import { expect, test, type Page } from '@playwright/test';

// The claim "works offline after one visit" in README depends on this test.
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test('every tool works offline after one online visit', async ({ page, context, browserName }) => {
  // Playwright's WebKit setOffline also cuts off the service worker (cached assets fail with "Load failed"). Checked by
  // hand 2026-12-19 with the server stopped: WebKit loads home and the tools from the cache and runs an example.
  test.skip(browserName === 'webkit', 'setOffline blocks the service worker in Playwright WebKit');
  test.setTimeout(90_000);
  await page.goto('./');
  await controlled(page);
  for (const path of ['lab/migration-landmines/', 'lab/backfill-planner/', 'lab/mismatch/']) await page.goto(path);
  await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 60_000 }); // mismatch: engine cached

  await context.setOffline(true);

  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Discover. Understand. Build.');

  await page.goto('lab/migration-landmines/');
  await page.locator('.lm[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('.lm-finding').first()).toContainText('TD01');

  await page.goto('lab/backfill-planner/');
  await page.locator('.bp[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: /13 chunks/ })).toBeVisible();

  await page.goto('lab/mismatch/');
  await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Report' })).toBeVisible();
  await page.getByLabel('File A (CSV, Parquet or JSON)').setInputFiles(['e2e/fixtures/customers.parquet', 'e2e/fixtures/customers.csv']);
  await expect(page.getByText(/customers\.parquet: 3 rows/)).toBeVisible(); // Parquet extension from cache
});
