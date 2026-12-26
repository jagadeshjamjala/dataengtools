import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { allowClipboard, onRequest } from './helpers';

// The clock is fixed so "today" is a known puzzle: launch day (2026-12-26) is #1, "The extra shipment" (FANOUT).
const DAY = (d: number) => new Date(2026, 11, 25 + d, 10, 0, 0); // local 10:00 on the day of Data Bug #d
const RIGHT = 'A join is multiplying rows';
const WRONG = 'The same data was loaded twice';

async function open(page: Page, day = 1) {
  await page.clock.setFixedTime(DAY(day));
  await page.goto('lab/daily-data-bug/');
  await page.locator('.db[data-ready]').waitFor();
}

test('play today: a wrong guess stays marked, the answer, share text, and progress survives a reload', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const urls: string[] = [];
  await allowClipboard(page, context, browserName);
  await open(page);
  onRequest(page, (u) => urls.push(u));
  await expect(page.getByRole('heading', { name: 'Data Bug #1' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Table shipments' })).toContainText('12');

  await page.getByRole('button', { name: WRONG }).click();
  await expect(page.getByRole('button', { name: `✕ ${WRONG} (wrong)` })).toBeDisabled();
  await expect(page.getByText('2 guesses left')).toBeVisible();
  await page.getByRole('button', { name: 'Show a hint' }).click();
  await expect(page.getByText('How many shipments does order 1 have?')).toBeVisible();
  await page.getByRole('button', { name: RIGHT }).click();
  await expect(page.getByRole('heading', { name: 'Solved in 2/3, with the hint' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Join Explosion Detective' })).toBeVisible();

  await page.getByRole('button', { name: 'Copy your result' }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^Data Bug #1 🟥🟩 2\/3 💡\ndataengtools: https:\/\/\S+\/lab\/daily-data-bug\/$/);
  expect(text).not.toContain(RIGHT);
  expect(urls).toEqual([]); // nothing fetched while playing

  await page.reload();
  await page.locator('.db[data-ready]').waitFor();
  await expect(page.getByRole('heading', { name: 'Solved in 2/3, with the hint' })).toBeVisible();
  await expect(page.locator('.db-stats')).toContainText('Played1');
  await expect(page.locator('.db-stats')).toContainText('Current streak1');
  // Only cause IDs and flags are stored.
  expect(await page.evaluate(() => localStorage.getItem('det:databug'))).toBe('{"1":{"guesses":["DUP_LOAD","FANOUT"],"hint":true,"daily":true}}');
  expect(errors).toEqual([]);
});

test('works with storage blocked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });
  });
  await open(page);
  await page.getByRole('button', { name: RIGHT }).click();
  await expect(page.getByRole('heading', { name: 'Solved in 1/3' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the archive plays an earlier bug without counting it, and every bug fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page, 10);
  await expect(page.getByRole('heading', { name: 'Data Bug #10' })).toBeVisible();
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  expect(await fits(), '#10').toBe(true);
  for (let k = 9; k >= 1; k--) {
    if (!(await page.locator('details.db-archive[open]').count())) await page.getByText(/Archive \(/).click();
    await page.getByRole('button', { name: new RegExp(`^#${k} `) }).click();
    await expect(page.getByRole('heading', { name: `Data Bug #${k}` })).toBeVisible();
    await expect(page.getByText("From the archive: it doesn't count toward your streak.")).toBeVisible();
    expect(await fits(), `#${k}`).toBe(true);
  }
  await page.getByRole('button', { name: RIGHT }).click(); // #1, from the archive
  await expect(page.locator('.db-stats')).toContainText('Played0');
});

for (const theme of ['light', 'dark'] as const) test(`passes axe with the answer shown (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  await open(page);
  await page.getByRole('button', { name: WRONG }).click();
  await page.getByRole('button', { name: RIGHT }).click();
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
});

test("home shows the practise group with both tools and today's Data Bug title", async ({ page }) => {
  await page.clock.setFixedTime(DAY(2));
  await page.goto('./');
  const group = page.locator('#m-practising');
  await expect(group.getByRole('heading', { name: 'I want to practise' })).toBeVisible();
  await expect(group.getByRole('link', { name: 'Daily Data Bug' })).toBeVisible();
  await expect(group.getByRole('link', { name: 'Broken Warehouse Lab' })).toBeVisible();
  await expect(group.getByText('Today: Data Bug #2, “November ended early”')).toBeVisible();
});
