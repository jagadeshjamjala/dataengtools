import { expect, test, type Page } from '@playwright/test';

async function open(page: Page) {
  await page.goto('lab/sql-edge-cases/');
  await page.locator('.se[data-ready]').waitFor();
  await expect(page.getByText('SQL engine ready')).toBeVisible({ timeout: 30_000 });
}

test('example: NOT IN with one NULL empties the result; nothing is fetched after loading', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.getByRole('button', { name: 'Try an example' }).click();
  const report = page.getByRole('region', { name: 'Edge cases' });
  const notIn = report.locator('.lm-finding', { hasText: 'SQL-001' });
  await expect(notIn.getByText('≠ result changed')).toBeVisible({ timeout: 30_000 });
  await notIn.locator('summary', { hasText: 'Edge case' }).click();
  await expect(notIn.getByText('With the edge case: 0 rows')).toBeVisible();
  await expect(report.locator('.lm-finding', { hasText: 'SQL-024' })).toBeVisible();
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('refuses anything but one SELECT, and files are out of reach', async ({ page }) => {
  await open(page);
  const box = page.getByLabel(/SELECT query/);
  await box.fill('DROP TABLE orders');
  await page.getByRole('button', { name: 'Try to break it' }).click();
  await expect(page.getByRole('alert')).toContainText('Only SELECT');
  await box.fill("SELECT * FROM read_csv('/etc/passwd')");
  await page.getByRole('button', { name: 'Try to break it' }).click();
  await page.getByRole('region', { name: 'Edge cases' }).locator('summary', { hasText: 'Base data' }).click();
  await expect(page.getByText(/disabled by configuration/).first()).toBeVisible();
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('region', { name: 'Edge cases' })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
