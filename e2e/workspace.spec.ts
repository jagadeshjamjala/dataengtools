import { expect, test } from '@playwright/test';
import { onRequest } from './helpers';

const CSV = 'customer_id,email\nC1,a@example.org\nC2,b@example.org\nC3,\n';

test('a file loaded once opens in another tool, in place; Back returns with it; only code is fetched', async ({ page, baseURL }) => {
  await page.goto('lab/csv-autopsy/');
  await page.locator('[data-ready]').waitFor();
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  onRequest(page, (u) => requests.push(u));
  await page.getByLabel(/CSV file/i).setInputFiles({ name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  const ws = page.locator('details.ws');
  await expect(ws.getByText('Files in this tab (1)')).toBeVisible();
  await ws.getByRole('button', { name: 'Open in Data Quality Detective' }).click();
  await expect(page).toHaveURL(/\/lab\/data-quality\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Data Quality Detective');
  await expect(page.getByText('All 3 rows analysed.')).toBeVisible();
  await expect(page.locator('section.related')).toBeHidden(); // that list belongs to CSV Autopsy's page
  await page.goBack();
  await expect(page).toHaveURL(/\/lab\/csv-autopsy\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CSV Autopsy');
  await expect(ws.getByText('Files in this tab (1)')).toBeVisible();
  // Nothing but the site's own code was requested: no file content went anywhere.
  for (const u of requests) expect(u.startsWith(`${baseURL}_astro/`) || u.startsWith(`${baseURL}duckdb/`), u).toBe(true);
});

test('masked files can be opened in another tool; files become tables for the SQL tool', async ({ page }) => {
  await page.goto('lab/data-masking/');
  await page.locator('.dk[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Mask the files' }).click();
  await page.getByRole('button', { name: 'Keep masked files for other tools' }).click();
  const ws = page.locator('details.ws');
  await expect(ws.getByText('masked_customers.csv')).toBeVisible();
  await ws.getByRole('checkbox', { name: 'masked_customers.csv' }).uncheck();
  await ws.getByRole('button', { name: 'Open in SQL Edge Case Generator' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SQL Edge Case Generator');
  await expect(page.getByText(/masked_orders from masked_orders\.csv \(8 rows\)/)).toBeVisible();
  await expect(page.getByLabel(/SELECT query/)).toHaveValue('SELECT *\nFROM masked_orders');
  await expect(page.getByText('SQL engine ready')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Try to break it' }).click();
  await expect(page.getByText('Result on the base data: 8 rows')).toBeAttached({ timeout: 30_000 });
});
