import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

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
  await expect(report.getByText(/Not evaluated: DQ-016/)).toBeVisible();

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

test('a chosen CSV file is checked with zero network requests', async ({ page }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.getByLabel(/Data file/).setInputFiles({ name: 'm.csv', mimeType: 'text/csv', buffer: Buffer.from('id,email\n1,a@x.com\n2,b@x\n3,c@x.com\n') });
  await expect(page.getByText('email: 1 of 3 values are not shaped like an email address.')).toBeVisible();
  expect(requests).toEqual([]);
});

test('Parquet loads through the self-hosted engine', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => !r.url().startsWith('http://localhost') && external.push(r.url()));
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
