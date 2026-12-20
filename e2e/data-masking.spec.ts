import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';

async function open(page: Page) {
  await page.goto('lab/data-masking/');
  await page.locator('.dk[data-ready]').waitFor();
  await page.waitForLoadState('networkidle'); // the worker script loads when the tool opens
}

test('example: mask two related files, joins kept, no originals in downloads, nothing sent anywhere', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('region', { name: 'Rules for orders.csv' })).toBeVisible();
  await expect(page.getByText('orders.csv.customer_id → customers.csv.customer_id')).toBeVisible();
  await expect(page.getByLabel('Method for customers.csv email')).toHaveValue('email');
  await page.getByRole('button', { name: 'Mask the files' }).click();
  const result = page.getByRole('region', { name: 'Masking result' });
  await expect(result.getByText(/✕ 0 failed/)).toBeVisible();
  await result.getByText(/^All \d+ checks/).click();
  await expect(result.getByText('6 joined rows before, 6 after.')).toBeVisible();
  await expect(page.getByLabel('Secret')).not.toHaveValue(''); // a random secret was made

  const dl = page.waitForEvent('download');
  await result.getByRole('button', { name: 'Download masked customers.csv' }).click();
  const masked = readFileSync((await (await dl).path())!, 'utf8');
  expect(masked).toContain('user001@example.com');
  expect(masked).not.toMatch(/john\.avery|John Avery|C101|555-010-2001/);
  const rep = page.waitForEvent('download');
  await result.getByRole('button', { name: 'Report (Markdown)' }).click();
  const report = readFileSync((await (await rep).path())!, 'utf8');
  expect(report).not.toMatch(/john|avery|C101|4111/i);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('a method that breaks a chosen preservation blocks masking until fixed', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByLabel('Method for customers.csv customer_id').selectOption('redact');
  const alert = page.locator('.dk-conflicts');
  await expect(alert).toContainText('Key uniqueness');
  await expect(alert).toContainText('Foreign keys');
  await expect(page.getByRole('button', { name: 'Mask the files' })).toBeDisabled();
  await page.getByLabel('Method for customers.csv customer_id').selectOption('token');
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mask the files' })).toBeEnabled();
  await expect(page.getByLabel('Profile')).toHaveValue('custom');
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Mask the files' }).click();
  await expect(page.getByRole('region', { name: 'Masking result' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
