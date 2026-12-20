import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/mismatch/');
  await page.locator('.mm[data-ready]').waitFor();
  await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 60_000 });
}
const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('example: causes are explained, unexplained shown, no console or CSP errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const report = page.getByRole('region', { name: 'Report' });
  await expect(report.getByRole('heading', { name: /differ in updated_at.*time zone shift/ })).toBeVisible();
  await expect(report.getByText(/differ in zip_code.*leading zeros/)).toBeVisible();
  await expect(report.getByText(/key only matches after trimming spaces/)).toBeVisible();
  await expect(report.getByText(/Duplicate keys: 0 in A.*1 in B/)).toBeVisible();
  await expect(report.getByText('quantity has different types: numbers in A, text in B. In B, 2 of 63 values are not numbers, unlike A.')).toBeVisible();
  await expect(report.getByText(/^Total unit_price: .* The largest share/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('dropped files cause zero network requests; Parquet loads without the CDN', async ({ page }) => {
  await open(page);
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByLabel('File A (CSV, Parquet or JSON)').setInputFiles(['e2e/fixtures/customers.parquet', 'e2e/fixtures/customers.csv']);
  await expect(page.getByText(/customers\.parquet: 3 rows, 4 columns/)).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const report = page.getByRole('region', { name: 'Report' });
  await expect(report.getByText(/differs in zip_code\. 1 \(100%\) leading zeros/)).toBeVisible();
  await expect(report.getByText(/differs in customer_name\. 1 \(100%\) upper\/lower case/)).toBeVisible();
  expect(requests).toEqual([]);
});

test('a JSON file compares against a CSV, with zero requests', async ({ page }) => {
  await open(page);
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByLabel('File A (CSV, Parquet or JSON)').setInputFiles(['e2e/fixtures/customers.ndjson', 'e2e/fixtures/customers.csv']);
  await expect(page.getByText(/customers\.ndjson: 3 rows, 4 columns/)).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const report = page.getByRole('region', { name: 'Report' });
  await expect(report.getByText(/differs in customer_name\. 1 \(100%\) upper\/lower case/)).toBeVisible();
  await expect(report.getByText(/balance has different types: text in A, numbers in B/)).toBeVisible();
  expect(requests).toEqual([]);
});

test('nested lists are compared item by item', async ({ page }) => {
  await open(page);
  await page.getByLabel('File A (CSV, Parquet or JSON)').setInputFiles(['e2e/fixtures/orders_v1.ndjson', 'e2e/fixtures/orders_v2.ndjson']);
  await expect(page.getByText(/orders_v1\.ndjson: 2 rows/)).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const items = page.getByRole('region', { name: /^Items in orders: one row per item, matched on order_id/ });
  await expect(items.getByText('1 row differs in status. 1 unexplained.')).toBeVisible();
  await expect(items.getByRole('cell', { name: '1001 · A-501' })).toBeVisible();
  await expect(items.getByRole('cell', { name: '‘delivered’' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report' }).getByText(/differs in orders/)).toHaveCount(0); // not one block of text
});

// The budget is Chromium's; Firefox and WebKit are slower here, so they get a looser ceiling (the time is logged).
test('two 100,000-row CSVs finish in under 10 seconds in Chromium', async ({ page, browserName }) => {
  test.setTimeout(60_000);
  const n = 100_000;
  const rows = (f: (i: number) => string) => ['order_id,customer_name,status,amount,updated_at', ...Array.from({ length: n }, (_, i) => f(i))].join('\n');
  const a = rows((i) => `${i},Customer ${i},Shipped,${(i / 7).toFixed(3)},2026-01-01 ${String(i % 24).padStart(2, '0')}:00:00`);
  const b = rows((i) => `${i},Customer ${i}${i % 10 ? '' : ' '},${i % 3 ? 'Shipped' : 'SHIPPED'},${(i / 7).toFixed(2)},2026-01-01 ${String((i % 24 + 5) % 24).padStart(2, '0')}:00:00`);
  await open(page);
  const t0 = Date.now();
  await page.getByLabel('File A (CSV, Parquet or JSON)').setInputFiles([csv('a.csv', a), csv('b.csv', b)]);
  await expect(page.getByText('a.csv: 100,000 rows')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('heading', { name: /differ in updated_at/ })).toBeVisible({ timeout: 20_000 });
  const ms = Date.now() - t0;
  console.log(`100k rows: ${ms} ms`);
  expect(ms).toBeLessThan(browserName === 'chromium' ? 10_000 : 20_000);
});

test('no-export mode builds profiling SQL', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: "Can't export data?" }).click();
  await expect(page.locator('pre')).toContainText("SELECT 'row_count' AS metric");
  await page.getByLabel('Table').fill('orders; DROP TABLE x');
  await expect(page.getByRole('alert')).toContainText('Table is required');
});

test('home hands two dropped files to the tool', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByText('Choose files').setInputFiles(['e2e/fixtures/customers.parquet', 'e2e/fixtures/customers.csv']);
  await page.getByRole('button', { name: 'Open File Difference Investigator' }).click();
  await expect(page).toHaveURL(/\/lab\/mismatch\/$/);
  await expect(page.getByText(/customers\.csv: 3 rows, 4 columns/)).toBeVisible({ timeout: 30_000 });
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Report' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
