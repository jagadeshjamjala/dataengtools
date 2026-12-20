import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/sql-edge-cases/');
  await page.locator('.se[data-ready]').waitFor();
  await expect(page.getByText('SQL engine ready')).toBeVisible({ timeout: 60_000 });
}

test('example: NOT IN with one NULL empties the result; nothing is fetched after loading', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByRole('button', { name: 'Try an example' }).click();
  const report = page.getByRole('region', { name: 'Edge cases' });
  const notIn = report.locator('.lm-finding', { hasText: 'SQL-001' });
  await expect(notIn.getByText('≠ result changed')).toBeVisible({ timeout: 30_000 });
  // Breaking an assertion opens the edge case.
  await expect(notIn.getByText('With the edge case: 0 rows')).toBeVisible();
  await expect(report.locator('.lm-finding', { hasText: 'SQL-024' })).toBeVisible();
  // The example's assertions (at least one row; revenue never NULL) make the NOT IN case incorrect.
  await expect(notIn.getByText('\u2715 incorrect')).toBeVisible();
  await expect(notIn.getByText(/Breaks .at least|Breaks .1 to/)).toBeVisible();
  await expect(report.getByText('\u2713 The base data passes every assertion.', { exact: false })).toBeVisible();
  const shrinkDone = notIn.getByText(/Removed \d+ base rows?/);
  await notIn.getByRole('button', { name: 'Shrink to the smallest failing data' }).click();
  await expect(shrinkDone).toBeVisible({ timeout: 30_000 });
  const dl = page.waitForEvent('download');
  await notIn.getByRole('button', { name: 'Download smallest test (.sql)' }).click();
  const script = readFileSync((await (await dl).path())!, 'utf8');
  expect(script).toContain('INSERT INTO "blocked_customers"');
  expect(script).toContain('NOT IN (SELECT customer_id FROM blocked_customers)');
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('refuses anything but one SELECT, and files are out of reach', async ({ page }) => {
  await open(page);
  const box = page.getByLabel(/SELECT query/);
  await box.fill('DROP TABLE orders');
  await page.getByRole('button', { name: 'Try to break it' }).click();
  await expect(page.getByRole('alert')).toContainText('Only SELECT');
  await box.fill("SELECT * FROM read_csv('/etc/passwd')");
  await page.getByRole('button', { name: 'Try to break it' }).click();
  await page.getByRole('region', { name: 'Edge cases' }).locator('summary', { hasText: 'Base data' }).click();
  await expect(page.getByText(/disabled by configuration/).first()).toBeVisible();
});

test('edit the base tables, add an assertion and a reference query', async ({ page }) => {
  await open(page);
  await page.getByLabel(/SELECT query/).fill('SELECT customer_id FROM customers WHERE customer_id NOT IN (SELECT customer_id FROM orders)');
  await page.getByRole('button', { name: 'Try to break it' }).click();
  const report = page.getByRole('region', { name: 'Edge cases' });
  await expect(report).toBeVisible({ timeout: 30_000 });
  // Reference query: NOT EXISTS is what was meant.
  await page.getByText('Reference query (optional').click();
  await page.getByLabel('Reference query').fill('SELECT c.customer_id FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id)');
  await page.getByLabel('Kind').selectOption('not_null');
  await page.getByRole('combobox', { name: /^Column/ }).selectOption('customer_id');
  await page.getByRole('button', { name: 'Add assertion' }).click();
  await page.getByRole('button', { name: 'Try to break it' }).click();
  await expect(report.locator('.lm-finding', { hasText: 'SQL-001' }).getByText('\u2715 incorrect')).toBeVisible({ timeout: 30_000 });
  // Edit: a NULL order on the base data makes the base itself incorrect.
  await report.locator('summary', { hasText: 'Base data and result' }).click();
  await report.getByRole('button', { name: 'Add a row to orders' }).click();
  await report.getByRole('button', { name: 'Run with these tables' }).click();
  await expect(page.getByText('\u2715 Incorrect on the base data.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/with your edits/)).toBeVisible();
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('region', { name: 'Edge cases' })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
