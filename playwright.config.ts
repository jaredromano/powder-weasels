import { defineConfig } from '@playwright/test';

const PORT = 8791;

export default defineConfig({
  testDir: 'test/e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: 'chrome', // the installed browser, so nothing has to be downloaded
    viewport: { width: 390, height: 844 },
    timezoneId: 'America/Denver',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `node test/e2e/server.ts ${PORT}`,
    url: `http://localhost:${PORT}/api/v2/mountains`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
