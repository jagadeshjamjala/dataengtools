import { expect, test, type Page } from '@playwright/test';
import { onRequest } from './helpers';
import { tools } from '../src/registry';
import { config } from '../src/config';

// Fail on any console error, which includes CSP violations.
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('home loads under the base path with no console or CSP errors', async ({ page }) => {
  const errors = watchErrors(page);
  const urls: string[] = [];
  onRequest(page, (u) => urls.push(u));
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Discover. Understand. Build.');
  await expect(page.locator('meta[http-equiv="content-security-policy"]')).toHaveAttribute('content', /connect-src 'self'/);
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
  expect(urls.filter((u) => /duckdb|engine/.test(u))).toEqual([]); // the file engine loads only on the mismatch tool
});

test('every same-site link resolves under the base path', async ({ page, request }) => {
  await page.goto('./');
  const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  const origin = new URL(page.url()).origin;
  const local = [...new Set(hrefs.filter((h) => new URL(h).origin === origin && !Object.values(config.sisters).some((x) => h.startsWith(x.url))).map((h) => h.split('#')[0]))];
  expect(local.length).toBeGreaterThan(0);
  for (const h of local) {
    expect(new URL(h).pathname.startsWith('/dataengtools/'), h).toBe(true);
    expect((await request.get(h)).status(), h).toBe(200);
  }
  expect((await request.get('sitemap.xml')).status()).toBe(200);
});

test('soon tools are not clickable', async ({ page }) => {
  await page.goto('./');
  for (const t of tools.filter((t) => t.status === 'soon')) {
    const card = page.locator('.trow', { hasText: t.name });
    await expect(card.getByText('Soon')).toBeVisible();
    await expect(card.locator('a')).toHaveCount(0);
  }
});

test('palette works by keyboard alone', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByRole('combobox', { name: 'Search tools' });
  await expect(input).toBeFocused();
  await page.keyboard.type('airflow');
  await expect(page.getByRole('option').nth(0)).toContainText('Pipeline Error Translator'); // Lab tools first
  await expect(page.getByRole('option').nth(1)).toContainText('Backfill Planner');
  await expect(page.getByRole('option', { name: /Apache Airflow.*Radar/ })).toBeVisible(); // then Radar profiles
  await page.keyboard.press('ArrowUp'); // wraps to the last option, a Radar profile
  await expect(page.getByRole('option').last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.palette')).not.toBeVisible();
  // Reachable by Tab too, not only the shortcut.
  await page.getByRole('button', { name: /Search tools/ }).focus();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
});

test('paste box suggests a tool with a reason, without redirecting', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Paste SQL or a command, or drop files.').fill('SEL * FROM orders');
  await expect(page.getByText('Looks like Teradata SQL (SEL).')).toBeVisible();
  await expect(page).toHaveURL(/\/dataengtools\/$/);
  await page.getByLabel('Paste SQL or a command, or drop files.').fill('hello');
  await expect(page.getByText('Nothing specific recognized.')).toBeVisible();
});

test('fits a 375px phone and toggles theme', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole('button', { name: /Switch to (dark|light) theme/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', /dark|light/);
});

test('every page in the sitemap fits a 375px phone', async ({ page, request }) => {
  const xml = await (await request.get('sitemap.xml')).text();
  const pages = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  expect(pages.length).toBeGreaterThanOrEqual(4);
  test.setTimeout(pages.length * 3000); // some tools load a 34 MB engine before the network is idle
  await page.setViewportSize({ width: 375, height: 800 });
  for (const p of pages) {
    await page.goto(p.replace(/^\/dataengtools\//, './'));
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), p).toBeLessThanOrEqual(375);
  }
});

test('every page has a title, description and a share image that exists', async ({ page, request }) => {
  const xml = await (await request.get('sitemap.xml')).text();
  for (const loc of [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname.replace(/^\/dataengtools\//, './'))) {
    await page.goto(loc);
    expect(await page.title(), loc).toMatch(/DataEngTools/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.{40,}/);
    const img = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(img, loc).toMatch(/^https:\/\/.+\/og\/[a-z-]+\.png$/);
    expect((await request.get('og/' + img!.split('/og/')[1])).status(), img!).toBe(200);
  }
});

test('old /tools/ links land on the Lab page, and /lab/ lists every live tool', async ({ page }) => {
  for (const t of tools.filter((t) => t.status === 'live' && !t.href)) {
    await page.goto(`tools/${t.id}/`);
    await expect(page).toHaveURL(new RegExp(`/dataengtools/lab/${t.id}/$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.name);
  }
  await page.goto('lab/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DE Tools Lab');
  await expect(page.getByRole('link', { name: 'Lab', exact: true })).toHaveAttribute('aria-current', 'page');
  for (const t of tools.filter((t) => t.status === 'live')) await expect(page.getByRole('link', { name: t.name, exact: true })).toBeVisible();
});

test('home: a starred tool shows under "Your tools" after a reload; sidebar jumps to a moment', async ({ page }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('region', { name: 'Your tools' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Favorite Backfill Planner' }).click();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Your tools' }).getByRole('link', { name: 'Backfill Planner' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: /My pipeline failed/ }).click();
  await expect(page).toHaveURL(/#m-failing$/);
});

test('moment icons are colored in light, dark and toggled themes', async ({ page }) => {
  const color = () => page.locator('#m-failing .ico.solid').evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  await page.waitForLoadState('networkidle'); // the toggle works once hydrated (WebKit hydrates later than Chromium)
  expect(await color()).toBe('rgb(190, 18, 60)');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click(); // the toggle sets data-theme
  await expect.poll(color).toBe('rgb(255, 122, 154)');
  await page.evaluate(() => { localStorage.clear(); delete document.documentElement.dataset.theme; });
  await page.emulateMedia({ colorScheme: 'dark' }); // the system setting alone
  expect(await color()).toBe('rgb(255, 122, 154)');
});
