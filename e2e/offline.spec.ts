import { expect, test, type Page } from '@playwright/test';

// The claim "works offline after one visit" in README depends on this test.
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test('every tool works offline after one online visit', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto('./');
  await controlled(page);
  for (const path of ['tools/migration-landmines/', 'tools/backfill-planner/', 'tools/mismatch/']) await page.goto(path);
  await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 30_000 }); // mismatch: engine cached

  await context.setOffline(true);

  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Tools for the data day you're actually having.");

  await page.goto('tools/migration-landmines/');
  await page.locator('.lm[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('.lm-finding').first()).toContainText('TD01');

  await page.goto('tools/backfill-planner/');
  await page.locator('.bp[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: /13 chunks/ })).toBeVisible();

  await page.goto('tools/mismatch/');
  await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Report' })).toBeVisible();
  await page.getByLabel('File A (CSV or Parquet)').setInputFiles(['e2e/fixtures/customers.parquet', 'e2e/fixtures/customers.csv']);
  await expect(page.getByText(/customers\.parquet: 3 rows/)).toBeVisible(); // Parquet extension from cache
});
