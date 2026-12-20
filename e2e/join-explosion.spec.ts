import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/join-explosion/');
  await page.locator('.je[data-ready]').waitFor();
  await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 60_000 });
}
const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('example: exact extra rows and revenue inflation, grain explained, no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByLabel('Measure to check (left table, optional)')).toHaveValue('revenue');
  await page.getByRole('button', { name: 'Check the join' }).click();
  const report = page.getByRole('region', { name: 'Report' });
  await expect(report.getByText('The INNER JOIN turns 100 rows of orders.csv into 124 (+24, +24.0%).')).toBeVisible();
  await expect(report.getByText('⚠ Adds rows')).toBeVisible();
  await expect(report.getByText(/They add 25 rows\./)).toBeVisible();
  await expect(report.getByText(/differ in is_current, valid_from/)).toBeVisible();
  await expect(report.getByText(/\+625\.00 from duplicate keys/)).toBeVisible();
  await page.getByLabel('Join type').selectOption('left');
  await page.getByRole('button', { name: 'Check the join' }).click();
  await expect(report.getByText('The LEFT JOIN turns 100 rows of orders.csv into 125 (+25, +25.0%).')).toBeVisible();
  expect(errors).toEqual([]);
});

test('dropped files cause zero network requests; a safe lookup says so', async ({ page }) => {
  await open(page);
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByLabel(/^Left table/).setInputFiles([
    csv('orders.csv', 'order_id,customer_id,amount\n1,10,5.00\n2,10,7.50\n3,11,1.25\n'),
    csv('customers.csv', 'customer_id,name\n10,Ava\n11,Liam\n'),
  ]);
  await expect(page.getByText('orders.csv: 3 rows, 3 columns')).toBeVisible();
  await page.getByRole('button', { name: 'Check the join' }).click();
  const report = page.getByRole('region', { name: 'Report' });
  await expect(report.getByText('✓ Safe')).toBeVisible();
  await expect(report.getByText(/Many-to-one \(N:1\)/)).toBeVisible();
  expect(requests).toEqual([]);
});

test('100,000 x 10,000 rows finish in under 10 seconds', async ({ page }) => {
  test.setTimeout(60_000);
  const orders = ['order_id,customer_id,revenue', ...Array.from({ length: 100_000 }, (_, i) => `${i},${i % 10_000},19.99`)].join('\n');
  const customers = ['customer_id,segment', ...Array.from({ length: 10_000 }, (_, i) => `${i % 9_900},${i < 9_900 ? 'A' : 'B'}`)].join('\n');
  await open(page);
  const t0 = Date.now();
  await page.getByLabel(/^Left table/).setInputFiles([csv('orders.csv', orders), csv('customers.csv', customers)]);
  await expect(page.getByText('orders.csv: 100,000 rows')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Check the join' }).click();
  await expect(page.getByText(/They add 1,000 rows\./)).toBeVisible({ timeout: 20_000 });
  const ms = Date.now() - t0;
  console.log(`join 100k x 10k: ${ms} ms`);
  expect(ms).toBeLessThan(10_000);
});

test('no-files mode writes the checks as SQL and rejects unsafe names', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: "Can't export data?" }).click();
  await expect(page.locator('pre')).toContainText('AS rows_after_inner_join');
  await page.getByLabel('Left table').fill('orders; DROP TABLE x');
  await expect(page.getByRole('alert')).toContainText('Left table is required');
  await expect(page.locator('pre')).toHaveCount(0);
});
