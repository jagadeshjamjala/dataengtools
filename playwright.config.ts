import { defineConfig } from '@playwright/test';
import { config } from './src/config';

// The preview server is started by `pnpm e2e` (Astro 7 preview detaches without a TTY).
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: `http://localhost:4321${config.base}` },
});
