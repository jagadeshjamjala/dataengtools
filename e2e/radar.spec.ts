import { expect, test } from '@playwright/test';

test('search and filters work by keyboard alone', async ({ page }) => {
  await page.goto('radar/');
  await page.locator('.rd[data-ready]').waitFor();
  await expect(page.getByText('27 of 27 tools')).toBeVisible();
  await page.getByRole('link', { name: 'Radar', exact: true }).focus();
  await page.keyboard.press('Tab'); // palette button
  await page.keyboard.press('Tab'); // theme
  await page.keyboard.press('Tab'); // skip past header to the page; then find the search box
  await page.getByLabel('Search', { exact: true }).focus();
  await page.keyboard.type('orchestration');
  await expect(page.getByText('3 of 27 tools')).toBeVisible();
  await page.keyboard.press('Tab'); // Category
  await page.keyboard.press('Tab'); // Difficulty
  await page.keyboard.press('Tab'); // License
  await page.keyboard.press('Tab'); // Runs
  await expect(page.getByLabel('Runs')).toBeFocused();
  await page.getByLabel('Runs').selectOption('local');
  await expect(page.getByText('1 of 27 tools')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dagster' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).press('Enter');
  await expect(page.getByText('27 of 27 tools')).toBeVisible();
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue('');
});

test('a profile shows when not to choose it, its real license and when it was checked', async ({ page }) => {
  await page.goto('radar/dbt/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('dbt (Core)');
  await expect(page.getByRole('heading', { name: "When we wouldn't choose it" })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Apache-2.0 (source code)' })).toHaveAttribute('href', /\/LICENSE$/);
  await expect(page.getByText(/not an open-source license/)).toBeVisible();
  await expect(page.getByText(/last checked/)).toBeVisible();
  const report = await page.getByRole('link', { name: 'Report outdated information' }).getAttribute('href');
  expect(report).toBe('https://github.com/jagadeshjamjala/dataengtools/issues/new?template=radar-outdated.yml&title=Outdated%3A%20dbt');
  await expect(page.getByRole('link', { name: 'Radar', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('"I want to…" chips filter by problem and can be turned off', async ({ page }) => {
  await page.goto('radar/');
  await page.locator('.rd[data-ready]').waitFor();
  const chip = page.getByRole('button', { name: 'Compare two datasets' });
  await chip.focus();
  await page.keyboard.press('Enter');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('3 of 27 tools')).toBeVisible();
  await expect(page.getByRole('link', { name: 'DataComPy' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('27 of 27 tools')).toBeVisible();
});

test('Lab and Radar link to each other', async ({ page }) => {
  await page.goto('lab/mismatch/');
  const related = page.getByRole('region', { name: 'Related open-source tools' });
  await expect(related.getByRole('link')).toHaveCount(3);
  await related.getByRole('link', { name: 'DataComPy' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DataComPy');
  await page.getByRole('link', { name: 'File Difference Investigator' }).click();
  await expect(page).toHaveURL(/\/lab\/mismatch\/$/);
});

test('lakeFS shows its source-available license plainly', async ({ page }) => {
  await page.goto('radar/lakefs/');
  await expect(page.getByRole('link', { name: 'Business Source License 1.1' })).toBeVisible();
  await expect(page.getByText('Source-available (not open source)')).toBeVisible();
  await expect(page.locator('.facts dt', { hasText: 'OSI-approved open source' }).locator('+ dd')).toHaveText('No');
});

test('alternative finder: pick a tool, see Radar tools for the same jobs', async ({ page }) => {
  await page.goto('radar/');
  await page.getByRole('link', { name: 'Alternative Finder' }).click();
  await page.locator('.rd[data-ready]').waitFor();
  await page.getByLabel('I use').selectOption('fivetran');
  await expect(page.getByRole('heading', { name: /Radar tools? for the same jobs/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'dlt' })).toBeVisible();
  await expect(page.getByText(/Covers \d of 3:/).first()).toBeVisible();
  await page.getByLabel('I use').selectOption('airflow');
  await expect(page.getByRole('link', { name: 'Dagster' })).toBeVisible();
  await expect(page.locator('.card h3 a', { hasText: /^Apache Airflow$/ })).toHaveCount(0);
});

test('stack builder: pick jobs, swap a tool, copy as Markdown', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('radar/');
  await page.getByRole('link', { name: 'Stack Builder' }).click();
  await page.locator('.rd[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Load data from an API' }).click();
  await page.getByRole('button', { name: 'Schedule a pipeline' }).click();
  await expect(page.getByRole('heading', { name: /tools? for 2 jobs/ })).toBeVisible();
  const scheduler = page.locator('.card', { hasText: 'Schedule a pipeline' }).getByLabel('Tool');
  await scheduler.selectOption('kestra');
  await page.getByRole('button', { name: 'Copy as Markdown' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
  const md = await page.evaluate(() => navigator.clipboard.readText());
  expect(md).toContain('**Schedule a pipeline**: Kestra');
  expect(md).toContain('**Load data from an API**:');
});
