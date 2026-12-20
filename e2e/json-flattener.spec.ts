import { expect, test, type Page } from '@playwright/test';
import { allowClipboard, onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/json-flattener/');
  await page.locator('.jf[data-ready]').waitFor();
}

test('example: tree, explode, cross-product warning, preview and SQL; copy', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByText('Schema inferred from all 4 records.')).toBeVisible();
  // The example explodes items: 2 + 1 + 1 (empty, kept) + 3 rows.
  await expect(page.getByText('1 record becomes ~1.75 rows')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'MUG-07' })).toBeVisible();
  await expect(page.getByText('key needs quoting').first()).toBeVisible();

  await page.getByRole('button', { name: 'Explode', exact: true }).click(); // payments, the other array
  await expect(page.getByRole('alert')).toContainText('cross product');
  await expect(page.getByRole('alert')).toContainText('2 × 2 = 4 rows');
  await expect(page.getByRole('link', { name: 'Join Explosion Detective' })).toBeVisible();

  await page.getByLabel('Warehouse').selectOption('duckdb');
  await expect(page.locator('pre code')).toContainText('LEFT JOIN LATERAL (SELECT unnest(json_extract(t.payload');
  await page.getByRole('button', { name: 'CREATE TABLE AS' }).click();
  await page.getByRole('button', { name: 'Copy CREATE TABLE' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('CREATE TABLE orders_flat AS');
  expect(errors).toEqual([]);
});

test('malformed JSON shows the line and column', async ({ page }) => {
  await open(page);
  await page.getByLabel(/^JSON: one object/).fill('{"a": 1,\n  "b": }');
  await expect(page.getByRole('alert')).toHaveText(/line 2, column 8/);
});

test('a big integer keeps every digit and is typed as text', async ({ page }) => {
  await open(page);
  await page.getByLabel(/^JSON: one object/).fill('[{"id": 9007199254740993}]');
  await expect(page.getByRole('cell', { name: '9007199254740993' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'id string' })).toBeVisible();
});

test('a dropped NDJSON file is read in this tab: no request carries it', async ({ page }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  const urls: string[] = [];
  onRequest(page, (u) => urls.push(u));
  const body = Array.from({ length: 1500 }, (_, i) => JSON.stringify({ id: i, tags: i % 2 ? ['a'] : [] })).join('\n');
  await page.getByLabel(/Or a JSON file/).setInputFiles({ name: 'events.ndjson', mimeType: 'application/x-ndjson', buffer: Buffer.from(body) });
  await expect(page.getByText('Schema inferred from 1,000 of 1,500 records.')).toBeVisible();
  expect(urls.filter((u) => !u.includes('flatten.worker'))).toEqual([]);
});

test('pasting JSON on the home page suggests this tool and carries the text', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Paste SQL or a command, or drop files.').fill('{"order_id": 1, "items": [{"sku": "A"}]}');
  await page.getByRole('button', { name: 'Open JSON Flattener' }).click();
  await expect(page).toHaveURL(/\/lab\/json-flattener\/$/);
  await page.locator('.jf[data-ready]').waitFor();
  await expect(page.getByText('Schema inferred from all 1 record.')).toBeVisible();
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByText('Schema inferred from all 4 records.')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
