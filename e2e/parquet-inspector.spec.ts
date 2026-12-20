import { expect, test, type Page } from '@playwright/test';
import { allowClipboard, onRequest } from './helpers';

const FIX = 'src/tools/parquet-inspector/fixtures';
async function open(page: Page) {
  await page.goto('lab/parquet-inspector/');
  await page.locator('.pq[data-ready]').waitFor();
}

test('example: summary with ranked findings, columns, DDL; copy leaves values out', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByText('1,200', { exact: true })).toBeVisible();
  for (const t of ['Small row groups', 'Money stored as floating point?', 'Timestamps not UTC-adjusted']) await expect(page.getByText(t, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Copy summary as Markdown' }).click();
  const md = await page.evaluate(() => navigator.clipboard.readText());
  expect(md).toContain('PQ11 Money stored as floating point?');
  expect(md).not.toContain('cust-'); // a value from the file

  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await expect(page.getByRole('rowheader', { name: 'items.list.element.sku' })).toBeVisible();
  await page.getByRole('button', { name: 'DDL', exact: true }).click();
  await page.getByLabel('Warehouse').selectOption('bigquery');
  await expect(page.locator('pre code')).toContainText('shift_start DATETIME');
  await page.getByRole('button', { name: 'Row groups', exact: true }).click();
  await expect(page.getByText(/^Row group 4: 300 rows/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a file renamed .parquet that is not Parquet says so', async ({ page }) => {
  await open(page);
  await page.getByLabel(/Parquet files/).setInputFiles({ name: 'orders.parquet', mimeType: 'application/octet-stream', buffer: Buffer.from('order_id,amount\n1,10.50\n') });
  await expect(page.getByRole('alert')).toHaveText("✕ orders.parquet: This isn't a Parquet file (missing PAR1 marker).");
});

test('several files: Files tab with sizes and schema drift; no request after dropping', async ({ page }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  const urls: string[] = [];
  onRequest(page, (u) => urls.push(u));
  await page.getByLabel(/Parquet files/).setInputFiles([`${FIX}/snappy.parquet`, `${FIX}/int96.parquet`, `${FIX}/zstd.parquet`]);
  await expect(page.getByText('Type of placed_at: TIMESTAMP(MICROS, UTC) → INT96')).toBeVisible();
  await expect(page.getByText(/3 of 3 files are under 32 MB/)).toBeVisible();
  await page.getByLabel('File', { exact: true }).selectOption({ label: 'int96.parquet' });
  await page.getByRole('button', { name: 'Summary', exact: true }).click();
  await expect(page.getByText('Legacy INT96 timestamps', { exact: true })).toBeVisible();
  expect(urls).toEqual([]);
});

test('home: a dropped Parquet file opens this tool', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByText('Choose files').setInputFiles([`${FIX}/nested.parquet`]);
  await page.getByRole('button', { name: 'Open Parquet Inspector' }).click();
  await expect(page).toHaveURL(/\/lab\/parquet-inspector\/$/);
  await expect(page.getByText('parquet-cpp-arrow', { exact: false })).toBeVisible();
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  for (const t of ['Summary', 'Columns', 'DDL', 'Metadata']) {
    await page.getByRole('button', { name: t, exact: true }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, t).toBeLessThanOrEqual(0);
  }
});

