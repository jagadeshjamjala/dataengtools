import { expect, test, type Page } from '@playwright/test';
import { allowClipboard } from './helpers';

async function open(page: Page) {
  await page.goto('lab/backfill-planner/');
  await page.locator('.bp[data-ready]').waitFor();
  await expect(page.getByLabel('Start running on')).not.toHaveValue(''); // the mount effect has run
}

test('example gives 13 chunks in 100 minutes, copy works, no console errors', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: '13 chunks, about 1h 40m (estimate)' })).toBeVisible();
  await expect(page.getByText('The last chunk is partial: 6 days')).toBeVisible();
  await page.getByRole('button', { name: 'Copy commands' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("airflow backfill create --dag-id 'orders_daily' --from-date 2026-01-01 --to-date 2026-01-07");
  expect(errors).toEqual([]);
});

test('start on or after the end is an error', async ({ page }) => {
  await open(page);
  await page.getByLabel('End date (exclusive: not included)').fill('2025-12-01');
  await expect(page.getByRole('alert')).toContainText('Start date must be before the end date');
});

test('blackout that leaves no room says so', async ({ page }) => {
  await open(page);
  await page.getByLabel('Minutes per chunk').fill('600');
  await page.getByLabel("Don't run between").check();
  await page.getByLabel('Blackout from').fill('18:00');
  await page.getByLabel('Blackout to').fill('10:00');
  await expect(page.getByRole('alert')).toContainText('No chunk can ever fit');
});

test('home hands a pasted Airflow command to the planner', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Paste SQL or a command, or drop files.').fill('airflow dags backfill -s 2026-01-01 -e 2026-01-31 orders_daily');
  await page.getByRole('button', { name: 'Open Backfill Planner' }).click();
  await expect(page).toHaveURL(/\/lab\/backfill-planner\/$/);
  await expect(page.getByLabel('Start running on')).not.toHaveValue('');
  await expect(page.getByLabel('End date (exclusive: not included)')).toHaveValue('2026-02-01');
  await expect(page.getByLabel('Output')).toHaveValue('airflow2');
  await expect(page.getByLabel('DAG id')).toHaveValue('orders_daily');
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: /13 chunks/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
