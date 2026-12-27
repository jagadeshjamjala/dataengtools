import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { allowClipboard, onRequest } from './helpers';
import { revenueTooHigh } from '../src/practice/lab/scenarios/revenue-too-high';

const slow = (b: string) => (b === 'chromium' ? 1 : 3);
const ready = (page: Page) => page.locator('.bw[data-ready]').waitFor({ timeout: 60_000 });
const editor = (page: Page) => page.getByLabel(/^SQL \(DuckDB\)/);
async function run(page: Page, sql: string) {
  await editor(page).fill(sql);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByText('Running…')).toBeHidden({ timeout: 30_000 });
}

test('builds in under 3 seconds with progress shown, then a scenario solved end to end with no requests and nothing typed stored', async ({ page, context, browserName }) => {
  test.setTimeout(90_000 * slow(browserName));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await page.goto('lab/broken-warehouse/');
  await expect(page.getByText(/Building the warehouse/)).toBeVisible();
  await ready(page);
  const built = Number((await page.getByText(/Built in [\d.]+ s/).textContent())!.match(/Built in ([\d.]+) s/)![1]);
  // The brief's 3 s target is for a laptop; CI runners are slower, so it is checked on local runs only.
  if (browserName === 'chromium' && !process.env.CI) expect(built, 'build time on this machine, engine download included').toBeLessThan(3);
  await expect(page.getByText(/which is \d+\.\d% higher/)).toBeVisible();
  await expect(page.locator('.bw-schema')).toContainText('20,000 rows');

  const urls: string[] = [];
  onRequest(page, (u) => urls.push(u));
  await page.getByRole('button', { name: 'Try an example' }).click();
  await editor(page).press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
  await expect(page.getByText(/^10 rows · \d+ ms/)).toBeVisible();
  // Results sit right under the SQL box (owner 2026-12-27), not below the side panel.
  const box = (await editor(page).boundingBox())!, res = (await page.getByRole('region', { name: 'Query results' }).boundingBox())!;
  expect(res.y - (box.y + box.height)).toBeLessThan(200);
  await page.screenshot({ path: test.info().outputPath('layout.png') });
  await page.getByRole('button', { name: 'Copy results' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^order_id\tcustomer_id\tcreated_at/);

  await run(page, "SELECT SUM(revenue) FROM fct_revenue WHERE order_date >= '2026-12-01'");
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText('Not the right number: yours is too high.')).toBeVisible();
  await page.getByRole('button', { name: 'Hint' }).click();
  await expect(page.getByText(revenueTooHigh.hints[0])).toBeVisible();

  await editor(page).fill(revenueTooHigh.answer.referenceSql);
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText('✓ Correct.')).toBeVisible();
  await page.getByLabel('Rows that should be excluded by status are counted').check();
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByRole('heading', { name: '✓ Solved' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Data Quality Detective' })).toBeVisible();

  expect(urls).toEqual([]);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).toContain('"det:lab":"{\\"revenue-too-high\\":\\"solved\\"}"');
  expect(stored).not.toMatch(/SELECT|fct_revenue|payments/i);
  expect(errors).toEqual([]);
});

test('a runaway query is stopped at 10 seconds and the lab recovers', async ({ page, browserName }) => {
  test.setTimeout(120_000 * slow(browserName));
  await page.goto('lab/broken-warehouse/');
  await ready(page);
  const t0 = Date.now();
  await editor(page).fill('SELECT SUM(a.amount * b.amount * c.amount) FROM orders a, orders b, orders c');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByText(/Stopped after 10 seconds\. The warehouse was rebuilt/)).toBeVisible({ timeout: 60_000 });
  expect(Date.now() - t0).toBeGreaterThanOrEqual(10_000);
  await ready(page);
  await run(page, 'SELECT COUNT(*) FROM orders');
  await expect(page.locator('.bw-table')).toContainText('20000');
});

test('Reset restores every table after DROP TABLE orders', async ({ page, browserName }) => {
  test.setTimeout(90_000 * slow(browserName));
  await page.goto('lab/broken-warehouse/');
  await ready(page);
  await run(page, 'DROP TABLE orders');
  await expect(page.locator('.bw-schema')).not.toContainText('orders 20,000');
  await run(page, 'SELECT COUNT(*) FROM orders');
  await expect(page.getByRole('alert')).toContainText(/orders/);
  await page.getByRole('button', { name: 'Reset database' }).click();
  await ready(page);
  await expect(page.getByText('Reset: every table is back to the start.')).toBeVisible();
  await run(page, "SELECT (SELECT COUNT(*) FROM orders) || '/' || (SELECT COUNT(*) FROM customers) AS counts");
  await expect(page.locator('.bw-table')).toContainText('20000/2000');
});

test('fits a 375px phone and passes axe with results and the answer shown (light and dark)', async ({ page, browserName }) => {
  test.setTimeout(90_000 * slow(browserName));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('lab/broken-warehouse/');
  await ready(page);
  await run(page, 'SELECT * FROM customer_dim LIMIT 5');
  await page.getByRole('button', { name: 'Give up' }).click();
  await expect(page.getByRole('heading', { name: 'Reference query' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(r.violations.map((v) => `${theme} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  }
});
