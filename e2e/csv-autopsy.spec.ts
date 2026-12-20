import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/csv-autopsy/');
  await page.locator('.ca[data-ready]').waitFor();
}

test('example: findings with lines, reader code, repair with quarantine, no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  const report = page.getByRole('region', { name: 'Autopsy' });
  await expect(report.getByText('10 findings')).toBeVisible();
  const wrong = report.locator('.lm-finding', { hasText: 'Records with the wrong number of fields' });
  await wrong.getByText(/^Where/).click();
  await expect(wrong.getByText(/Line 10 · byte \d+ · record 8 · 7 fields, expected 6/)).toBeVisible();
  await expect(report.locator('.lm-finding', { hasText: 'Invisible characters' }).locator('pre')).toHaveCount(1);

  await report.getByRole('button', { name: 'DuckDB' }).click();
  await expect(report.locator('pre code')).toContainText('store_rejects = true');

  await report.getByRole('group', { name: 'Trim spaces in' }).getByLabel('city').check();
  await report.getByRole('button', { name: 'Preview repair' }).click();
  await expect(report.getByText('8 records kept, 1 quarantined.')).toBeVisible();
  await expect(report.getByText('Values trimmed: 1')).toBeVisible();
  const dl = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Repaired CSV' }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('customers_export.repaired.csv');
  const csv = readFileSync((await file.path())!, 'utf8');
  expect(csv).toContain('1003,Sam\u00A0Ortiz,sam@example.com,2026-01-20,Boston,NULL\r\n'); // CRLF: most of the example's lines end that way
  expect(csv).not.toContain('Houston');
  expect(errors).toEqual([]);
});

test('a chosen file is read with zero network requests', async ({ page }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('id;name\n1;Ava\n2;Lee\n')]);
  await page.getByLabel(/^CSV file/).setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: bom });
  const report = page.getByRole('region', { name: 'Autopsy' });
  await expect(report.getByText(/UTF-8 with BOM, semicolon-separated/)).toBeVisible();
  await expect(report.locator('.lm-finding strong', { hasText: 'Byte order mark at the start' })).toBeVisible();
  expect(requests).toEqual([]);
});

test('severity filter hides findings', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  const report = page.getByRole('region', { name: 'Autopsy' });
  await expect(report.locator('.lm-finding')).toHaveCount(10);
  await report.getByLabel(/^info/).uncheck();
  await report.getByLabel(/^low/).uncheck();
  await expect(report.locator('.lm-finding')).toHaveCount(7);
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('region', { name: 'Autopsy' }).locator('summary').first().click();
  await page.getByRole('button', { name: 'Preview repair' }).click();
  await expect(page.getByText(/records kept/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
