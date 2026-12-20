import { expect, test, type Page } from '@playwright/test';

// Release checklist: invalid and empty inputs get a message, never a crash or a blank page.
const EMPTY = { name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) };
const BINARY = { name: 'image.csv', mimeType: 'text/csv', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0xff, 0xfe, 0x00, 0x01, 0x02]) };

const tools: { id: string; input: (p: Page) => ReturnType<Page['locator']> }[] = [
  { id: 'csv-autopsy', input: (p) => p.getByLabel(/CSV file/) },
  { id: 'data-quality', input: (p) => p.getByLabel(/^Data file/) },
  { id: 'data-masking', input: (p) => p.getByLabel(/Files to mask/) },
  { id: 'schema-drift', input: (p) => p.locator('input[type=file]').first() },
  { id: 'sql-edge-cases', input: (p) => p.locator('input[type=file]').first() },
  { id: 'json-flattener', input: (p) => p.getByLabel(/Or a JSON file/) },
  { id: 'parquet-inspector', input: (p) => p.getByLabel(/Parquet files/) },
];

for (const t of tools) {
  test(`${t.id}: empty and binary files get a message, not a crash`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`lab/${t.id}/`);
    await page.locator('[data-ready]').first().waitFor();
    for (const f of [EMPTY, BINARY]) {
      await t.input(page).setInputFiles(f);
      await page.waitForTimeout(800);
      const said = (await page.getByRole('alert').allTextContents()).join(' ') + (await page.locator('.lm-finding, [role=status]').allTextContents()).join(' ');
      expect(said.trim(), `${t.id} ${f.name}`).not.toBe('');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}

for (const id of ['mismatch', 'join-explosion']) {
  test(`${id}: an empty file pair gets a message, not a crash`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`lab/${id}/`);
    await page.locator('[data-ready]').first().waitFor();
    await expect(page.getByText('File engine ready')).toBeVisible({ timeout: 60_000 });
    await page.locator('input[type=file]').first().setInputFiles([EMPTY, { ...EMPTY, name: 'empty2.csv' }]);
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });
}
