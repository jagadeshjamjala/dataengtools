import { expect, test, type Page } from '@playwright/test';
import { allowClipboard } from './helpers';

async function open(page: Page) {
  await page.goto('lab/error-translator/');
  await page.locator('.lm[data-ready]').waitFor();
}

test('example explains the database error first, the wrapper last; copy leaves the log out', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: 'Recognized 2 errors' })).toBeVisible();
  const titles = page.locator('.lm-finding .lm-head strong');
  await expect(titles).toHaveText(['Duplicate key violates unique constraint (23505)', 'Task exited with return code 1']);
  await expect(page.locator('.lm-finding').first().locator('dd')).toHaveText('orders_pkey');
  await page.getByRole('button', { name: 'Copy as Markdown' }).click();
  const md = await page.evaluate(() => navigator.clipboard.readText());
  expect(md).toContain('## Duplicate key violates unique constraint (23505)');
  expect(md).not.toContain('orders_daily.py');
  expect(errors).toEqual([]);
});

test('an unknown error is not recognized, honestly, with what would help', async ({ page }) => {
  await open(page);
  await page.getByLabel('Error message or log').fill('Traceback (most recent call last):\nacme.errors.WidgetError: the frobnicator is sad');
  await expect(page.getByRole('heading', { name: 'Not recognized' })).toBeVisible();
  await expect(page.getByText("This error isn't in the catalog.")).toBeVisible();
  await expect(page.getByText('acme.errors.WidgetError: the frobnicator is sad', { exact: true })).toBeVisible();
});

test('pasting an error on the home page suggests this tool and carries the text', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Paste SQL or a command, or drop files.').fill('ERROR:  deadlock detected');
  await page.getByRole('button', { name: 'Open Pipeline Error Translator' }).click();
  await expect(page).toHaveURL(/\/lab\/error-translator\/$/);
  await page.locator('.lm[data-ready]').waitFor();
  await expect(page.getByRole('heading', { name: 'Recognized 1 error' })).toBeVisible();
  await expect(page.locator('.lm-finding strong').first()).toHaveText('Deadlock detected (40P01)');
});
