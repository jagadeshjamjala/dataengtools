import { defineConfig, devices } from '@playwright/test';
import { config } from './src/config';

// The preview server is started by `pnpm e2e` (Astro 7 preview detaches without a TTY).
// WebKit stands in for Safari, Firefox for Firefox: the same engines, not the branded browsers.
export default defineConfig({
  testDir: 'e2e',
  // On CI, failures become run annotations, readable through the public API (job logs need admin).
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://localhost:4321${config.base}` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // Both start the 35 MB DuckDB engine 2-3x slower than Chromium (4 s and 7.5 s alone, measured 2026-12-19).
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, timeout: 90_000 },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, timeout: 90_000 },
  ],
});
