import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.UNDERLOCK_TEST_PORT ?? 4188);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testMatch: ['**/tests/ui*.spec.ts'],
  workers: 1,
  timeout: 30_000,
  reporter: 'list',
  outputDir: '.omx/qa/browser-results',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    baseURL,
    storageState: {
      cookies: [],
      origins: [{ origin: baseURL, localStorage: [{ name: 'underlock-puzzle-profile', value: '"skip"' }] }],
    },
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: process.env.UNDERLOCK_E2E_DEV === '1' ? 'npm run dev' : 'npm start',
    env: { PORT: String(port), UNDERLOCK_OFFLINE: '1', UNDERLOCK_FIXED_PRACTICE: '1' },
    url: baseURL,
    timeout: 30_000,
    reuseExistingServer: false,
  },
});
