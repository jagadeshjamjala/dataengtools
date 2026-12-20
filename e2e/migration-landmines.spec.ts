import { expect, test, type Page } from '@playwright/test';
import { allowClipboard } from './helpers';

// The page is server-rendered; wait until React has hydrated the tool before interacting.
async function open(page: Page) {
  await page.goto('lab/migration-landmines/');
  await page.locator('.lm[data-ready]').waitFor();
}

const ACCEPTANCE = `SEL store_id,
    7/2 AS half_week,
    SUM(sales) OVER (PARTITION BY store_id ORDER BY sale_dt) AS total
FROM sales  -- don't flag 9/4 in here
QUALIFY ROW_NUMBER() OVER (PARTITION BY store_id ORDER BY returned_dt) = 1;`;

test('tool page: example, findings, copy, no console errors', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: /findings?:/ })).toBeVisible();
  await expect(page.locator('.lm-finding').first()).toContainText('TD01 Integer division');
  await page.getByRole('button', { name: 'Copy as Markdown' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('### Migration Landmines: Teradata');
  await page.getByRole('radio', { name: 'SQL Server' }).check();
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('.lm-finding').first()).toContainText('MS01');
  expect(errors).toEqual([]);
});

test('acceptance query: TD01, TD03, TD09 with line jumps', async ({ page }) => {
  await open(page);
  await page.getByLabel('SQL', { exact: true }).fill(ACCEPTANCE);
  const heads = page.locator('.lm-finding:not(.grouped) .lm-head');
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(0)).toContainText('line 2');
  await expect(heads.nth(1)).toContainText('line 3');
  await expect(heads.nth(2)).toContainText('line 5');
  await heads.nth(2).getByRole('button', { name: 'line 5' }).click();
  await expect(page.locator('.lm-code li.hit').filter({ hasText: 'QUALIFY' })).toBeFocused();
  await page.getByRole('radio', { name: 'Databricks' }).check();
  await expect(heads).toHaveCount(1);
  await expect(page.locator('.lm-finding').first()).toContainText('Integer / integer returns a DOUBLE.');
  await expect(page.getByText('Not landmines on Databricks')).toBeVisible();
});

test('nothing found says what was checked', async ({ page }) => {
  await open(page);
  await page.getByLabel('SQL', { exact: true }).fill('SELECT a FROM t;');
  await expect(page.getByText(/No known landmines found\. This checks \d+ rules; it isn't proof/)).toBeVisible();
});

test('home hands pasted SQL to the tool in memory, without a reload or the SQL in the URL', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 42));
  await page.getByLabel('Paste SQL or a command, or drop files.').fill(ACCEPTANCE);
  await page.getByRole('button', { name: 'Open Migration Landmines' }).click();
  await expect(page).toHaveURL(/\/dataengtools\/lab\/migration-landmines\/$/);
  await expect(page.getByLabel('SQL', { exact: true })).toHaveValue(ACCEPTANCE);
  await expect(page.locator('.lm-finding:not(.grouped)')).toHaveCount(3);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(42); // same document
  expect(page.url()).not.toContain('SEL');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Discover. Understand. Build.');
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('.lm-finding').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
