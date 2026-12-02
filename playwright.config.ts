import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/e2e',
  timeout: 80_000,
  workers: 1,
  use: {
    baseURL: process.env.WORKSPACE_E2E_ORIGIN,
    channel: 'chromium',
    launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
    trace: 'retain-on-failure',
  },
});
