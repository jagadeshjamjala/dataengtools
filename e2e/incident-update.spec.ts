import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { allowClipboard } from './helpers';

async function open(page: Page) {
  await page.goto('lab/incident-update/');
  await page.locator('.iu[data-ready]').waitFor();
}
const output = (page: Page) => page.locator('pre.iu-out code');

test('example: business Slack update as in the brief; copy; every audience and channel', async ({ page, context, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await allowClipboard(page, context, browserName);
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(output(page)).toContainText('*Next update:* by Mar 8, 1:00 PM EDT (17:00 UTC)');
  await page.getByRole('button', { name: 'Copy Slack update' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("*[SEV2] Sales dashboard shows yesterday's numbers*");
  await page.getByRole('button', { name: 'Email' }).click();
  await expect(output(page)).toContainText('Subject: [SEV2]');
  await page.getByRole('button', { name: 'Engineering' }).click();
  await expect(output(page)).toContainText('- Mar 8, 1:30 AM EST (06:30 UTC): Order file did not arrive');
  expect(errors).toEqual([]);
});

test('no "next update": the output is blocked with a clear message', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByLabel(/^Next update by/).fill('');
  await expect(page.getByRole('alert')).toContainText('Set "Next update by"');
  await expect(output(page)).toHaveCount(0);
});

test('resolved: required fields, then the postmortem outline', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByLabel('Status').selectOption('resolved');
  await expect(page.getByRole('alert')).toContainText('say what was corrected');
  await page.getByLabel('What was corrected (required)').fill('Reloaded the late file');
  await page.getByLabel('Which data is now correct (required)').fill('All orders from Mar 7 on');
  await page.getByLabel(/rerun or refresh/).fill('Nobody needs to do anything');
  await expect(output(page)).toContainText('*What you need to do:* Nobody needs to do anything.');
  await page.getByRole('button', { name: 'Write postmortem outline' }).click();
  await expect(page.getByLabel('Postmortem outline')).toContainText('> Blameless');
});

test('jargon and blame hints for business users, not blocking', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByLabel('Cause (optional)').fill('The upstream team broke the partition');
  await expect(page.getByText(/Jargon in Cause: "upstream"/)).toBeVisible();
  await expect(page.getByText(/Blame wording in Cause: "upstream team broke"/)).toBeVisible();
  await expect(output(page)).toContainText('The upstream team broke the partition');
  await page.getByRole('button', { name: 'Engineering' }).click();
  await expect(page.getByText(/Jargon in Cause/)).toHaveCount(0);
});

test('download, then open: the same form and the same update', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByLabel('What happened').fill('Owner paged');
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByRole('button', { name: 'Engineering' }).click();
  const before = await output(page).textContent();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download incident (.json)' }).click()]);
  const path = await dl.path();
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Open incident (.json)').setInputFiles(path);
  await expect(output(page)).toHaveText(before!);
  expect(JSON.parse(readFileSync(path, 'utf8')).format).toBe('dataengtools.incident/1');
  await page.getByLabel('Open incident (.json)').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}') });
  await expect(page.getByRole('status')).toContainText("This isn't an incident saved by this tool");
});

test('fits a 375px phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page);
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Engineering' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
