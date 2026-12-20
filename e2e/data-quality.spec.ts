import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/data-quality/');
  await page.locator('.dq[data-ready]').waitFor();
}

test('example: findings by severity, rows, column profiles with a histogram, exports without values', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  const report = page.getByRole('region', { name: 'Quality report' });
  await expect(report.getByText('All 60 rows analysed.')).toBeVisible();
  const dup = report.locator('.lm-finding', { hasText: 'Exact duplicate rows' });
  await expect(dup.getByText('confirmed')).toBeVisible();
  await expect(report.getByText('1 row(s) where ship_date is before order_date.')).toBeVisible();
  await expect(report.getByText('customer_id: 2 value(s) not found in customers.csv.customer_id.')).toBeVisible();
  await expect(report.getByText('80 \u2192 60 rows (-25.0%; threshold \u00B120.0%).')).toBeVisible();

  await report.getByLabel('high (').uncheck();
  await expect(dup).toHaveCount(0);

  await report.locator('.dq-col summary', { hasText: 'amount' }).click();
  await expect(report.getByRole('img', { name: 'Distribution of amount' })).toBeVisible();

  const dl = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Report (Markdown)' }).click();
  const md = readFileSync((await (await dl).path())!, 'utf8');
  expect(md).toContain('DQ-003');
  expect(md).not.toMatch(/user5@example|Germny|returnd/);
  expect(errors).toEqual([]);
});

test('rule builder: suggested and hand-made rules, score with coverage, failing rows, dbt code', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  const rules = page.getByRole('region', { name: 'Your rules' });
  await rules.getByRole('button', { name: 'Suggest rules from the data' }).click();
  await expect(rules.locator('.lm-finding strong', { hasText: 'customer_id exists in customers.csv.customer_id' })).toBeVisible();
  await rules.getByLabel('Check').selectOption('range');
  await rules.getByLabel('Column', { exact: true }).selectOption('amount');
  await rules.getByLabel('Minimum (empty = none)').fill('0');
  await rules.getByLabel('Weight').fill('3');
  await rules.getByLabel(/Critical/).check();
  await rules.getByRole('button', { name: 'Add rule' }).click();
  await rules.getByLabel('Check').selectOption('relationship');
  await rules.getByLabel('Column', { exact: true }).selectOption('order_id');
  await rules.getByLabel('Column there').fill('no_such_column');
  await rules.getByRole('button', { name: 'Add rule' }).click();
  await expect(rules.getByText('Not evaluated: customers.csv has no column no_such_column.')).toBeVisible();
  // (58/60 × 1 + 59/60 × 3) / 4 = 97.9
  await expect(rules.getByText('97.9 / 100')).toBeVisible();
  await expect(rules.getByText(/Coverage: 2 of 3 rules evaluated \(weight 4 of 7\)/)).toBeVisible();
  await expect(rules.getByText(/1 critical rule failing: amount is a number/)).toBeVisible();

  const dl = page.waitForEvent('download');
  await rules.locator('.lm-finding', { hasText: 'amount is a number' }).getByRole('button', { name: 'Download failing rows (CSV)' }).click();
  expect(readFileSync((await (await dl).path())!, 'utf8')).toMatch(/^data_row,order_id,[^\n]*\r\n16,1016,/);
  await rules.getByRole('button', { name: 'dbt' }).click();
  await expect(rules.getByText(/dbt_utils\.accepted_range:/)).toBeVisible();
});

test('a chosen CSV file is checked with zero network requests', async ({ page }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByLabel(/Data file/).setInputFiles({ name: 'm.csv', mimeType: 'text/csv', buffer: Buffer.from('id,email\n1,a@x.com\n2,b@x\n3,c@x.com\n') });
  await expect(page.getByText('email: 1 of 3 values are not shaped like an email address.')).toBeVisible();
  expect(requests).toEqual([]);
});

test('Parquet loads through the self-hosted engine', async ({ page }) => {
  const external: string[] = [];
  onRequest(page, (u) => !u.startsWith('http://localhost') && external.push(u));
  await open(page);
  await page.getByLabel(/Data file/).setInputFiles('e2e/fixtures/customers.parquet');
  await expect(page.getByText('3 rows, 4 columns')).toBeVisible({ timeout: 30_000 });
  expect(external).toEqual([]);
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.locator('.dq-col summary').first().click();
  await expect(page.getByRole('region', { name: 'Quality report' })).toBeVisible();
  const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > 376).slice(0, 5).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
  expect(wide).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
