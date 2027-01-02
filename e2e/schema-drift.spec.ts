import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/schema-drift/');
  await page.locator('.sd[data-ready]').waitFor();
}

test('example: risks, both directions, usage lines, validation and migration SQL, no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  const report = page.getByRole('region', { name: 'Drift report' });
  await expect(report.getByRole('heading', { name: '11 changes, 8 high risk' })).toBeVisible();
  const rename = report.locator('.lm-finding', { hasText: 'customer_id: Removed (possible rename)' });
  await expect(rename.getByText(/may be a rename to cust_id.*not confirmed/i)).toBeVisible();
  await expect(rename.getByText('lines 1, 4 (a name match: check each)')).toBeVisible();
  await expect(report.getByText('WHERE amount <> ROUND(amount, 1);').first()).toBeVisible(); // validation queries, and again as the migration's preflight
  // One plan, safe by default (DET-001/002): the rename is undecided, NOT NULL waits for a backfill, DROPs are held.
  const sqlBox = report.locator('pre').filter({ hasText: 'Migration for PostgreSQL' });
  await expect(report.getByText(/Not ready to run as a whole: 1 possible rename not decided, 1 NOT NULL without a backfill, 3 destructive statements left out/)).toBeVisible();
  await expect(sqlBox).toContainText('-- ALTER TABLE sales.orders DROP COLUMN note; -- DESTRUCTIVE: not included until you acknowledge it');
  await expect(sqlBox).not.toContainText('RENAME COLUMN');
  await report.getByRole('combobox', { name: /customer_id → cust_id/ }).selectOption('rename');
  await report.getByRole('textbox', { name: 'status' }).fill("'new'");
  await report.getByRole('checkbox', { name: /Include the 3 DESTRUCTIVE statements/ }).check();
  await expect(report.getByText(/Not ready to run/)).toBeHidden();
  await expect(sqlBox).toContainText('ALTER TABLE sales.orders DROP COLUMN note; -- DESTRUCTIVE');
  await expect(sqlBox).toContainText("UPDATE sales.orders SET status = 'new' WHERE status IS NULL;");

  const dl = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Migration SQL' }).click();
  const file = readFileSync((await (await dl).path())!, 'utf8');
  expect(file).toContain('RENAME COLUMN customer_id TO cust_id;');
  expect(file).not.toContain('DROP COLUMN customer_id');

  await page.getByLabel('SQL dialect (DDL types and generated SQL)').selectOption('bigquery');
  await expect(report.getByText(/BigQuery's DDL has no statement to make an existing column NOT NULL/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('data against a declared schema: confirmed losses with row numbers, zero network requests', async ({ page }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByLabel('Baseline (what readers expect today)').fill('CREATE TABLE orders (id INT NOT NULL, code VARCHAR(3));');
  await page.locator('.sd input[type=file]').nth(1).setInputFiles({ name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from('id,code\n1,abc\n2,abcd\n,ab\n') });
  const report = page.getByRole('region', { name: 'Drift report' });
  await expect(report.getByRole('heading', { name: 'Incoming data against the baseline schema' })).toBeVisible();
  await expect(report.getByText(/code: 1 of 3 values longer than 3 characters \(confirmed; rows 2\)/)).toBeVisible();
  await expect(report.getByText(/id: 1 of 3 values empty, but the column is NOT NULL/)).toBeVisible();
  expect(requests).toEqual([]);
});

test('home hands two pasted CREATE TABLEs to the tool, split into baseline and incoming', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Paste SQL or a command, or drop files.').fill('CREATE TABLE t (a INT);\nCREATE TABLE t (a BIGINT);');
  await page.getByRole('button', { name: 'Open Schema Drift Investigator' }).click();
  await expect(page).toHaveURL(/\/lab\/schema-drift\/$/);
  await expect(page.getByRole('region', { name: 'Drift report' }).getByText('a: Integer widened')).toBeVisible();
  expect(page.url()).not.toContain('CREATE');
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('region', { name: 'Drift report' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
