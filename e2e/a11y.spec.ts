import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// WCAG 2.1 A/AA rules from axe-core on every page in the sitemap, light and dark, plus each tool after its example.
const wcag = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
// axe runs 2-3x slower in Firefox and WebKit, so their time budgets are larger.
const slow = (browserName: string) => (browserName === 'chromium' ? 1 : 3);
const summary = (v: { id: string; nodes: { target: unknown[] }[] }[]) => v.map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);

test('every page passes axe (WCAG 2.1 AA) in light and dark', async ({ page, request, browserName }) => {
  const xml = await (await request.get('sitemap.xml')).text();
  const pages = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname.replace(/^\/dataengtools\//, './'));
  test.setTimeout(pages.length * 2 * 4000 * slow(browserName));
  const found: string[] = [];
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
    for (const p of pages) {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      const r = await new AxeBuilder({ page }).withTags(wcag).analyze();
      found.push(...summary(r.violations).map((v) => `${theme} ${p} ${v}`));
    }
  }
  expect(found).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) test(`tools with their example results shown pass axe (${theme})`, async ({ page, browserName }) => {
  test.setTimeout(120_000 * slow(browserName));
  await page.emulateMedia({ colorScheme: theme });
  const found: string[] = [];
  for (const id of ['migration-landmines', 'mismatch', 'join-explosion', 'error-translator', 'csv-autopsy', 'schema-drift', 'data-quality', 'sql-edge-cases', 'data-masking', 'backfill-planner', 'json-flattener', 'parquet-inspector', 'incident-update']) {
    await page.goto(`lab/${id}/`);
    await page.locator('[data-ready]').first().waitFor();
    await page.waitForLoadState('networkidle');
    const ex = page.getByRole('button', { name: 'Try an example' });
    await expect(ex).toBeEnabled({ timeout: 30_000 });
    await ex.click();
    await page.waitForTimeout(1500);
    if (id === 'data-masking') { await page.getByRole('button', { name: 'Mask the files' }).click(); await page.waitForTimeout(500); }
    const r = await new AxeBuilder({ page }).withTags(wcag).analyze();
    found.push(...summary(r.violations).map((v) => `${id} ${v}`));
  }
  expect(found).toEqual([]);
});
