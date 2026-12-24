import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, EXTERNAL_BASE_URL, STORAGE_STATE } from './tests/setup/env';

/**
 * Playwright E2E tests. See tests/README.md for how to run them.
 * @see https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
    testDir: './tests',
    globalSetup: './tests/setup/global-setup.ts',

    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: process.env.CI ? 1 : undefined,

    reporter: [['html', { open: 'never' }], ['list']],

    use: {
        baseURL: BASE_URL,
        // Signed in as the test user (saved by global-setup); tests that need a
        // signed-out browser override this with test.use({ storageState: ... }).
        storageState: STORAGE_STATE,
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
        video: 'retain-on-failure',
    },

    // Chromium by default; set E2E_ALL_BROWSERS=1 to also run Firefox and WebKit
    // (needs `npx playwright install firefox webkit`).
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                // Optional: use an already-installed Chromium instead of `npx playwright install`
                launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
            },
        },
        ...(process.env.E2E_ALL_BROWSERS
            ? [
                  { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
                  { name: 'webkit', use: { ...devices['Desktop Safari'] } },
              ]
            : []),
    ],

    // Local mode: start the API (against the throwaway E2E database) and the Vite dev server.
    // With E2E_BASE_URL set, nothing is started and the tests use that app instead.
    webServer: EXTERNAL_BASE_URL
        ? undefined
        : [
              {
                  command: 'node tests/setup/start-api.mjs',
                  url: 'http://127.0.0.1:3001/api/health',
                  reuseExistingServer: !process.env.CI,
                  timeout: 60 * 1000,
              },
              {
                  command: 'npm run dev -- --port 5173 --strictPort',
                  url: 'http://localhost:5173',
                  reuseExistingServer: !process.env.CI,
                  timeout: 120 * 1000,
              },
              {
                  command: 'npx vite build --logLevel warn && npm run preview -- --port 4173 --strictPort',
                  url: 'http://localhost:4173',
                  reuseExistingServer: !process.env.CI,
                  timeout: 120 * 1000,
              },
          ],
});
