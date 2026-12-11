import { test as base, expect, Page } from '@playwright/test';
import { TEST_USER } from '../setup/env';

export { TEST_USER };

/**
 * `authenticatedPage` is a page that is already signed in: the browser context reuses
 * the session saved by tests/setup/global-setup.ts (see `storageState` in playwright.config.ts),
 * so tests do not have to log in one by one (the API limits logins to 10 a minute).
 */
export const test = base.extend<{ authenticatedPage: Page }>({
    authenticatedPage: async ({ page }, use) => {
        await page.goto('/dashboard');
        await page.waitForURL(/\/dashboard|\/choose-team|\/waiting-for-approval/, { timeout: 10000 });
        await use(page);
    },
});

export { expect };

/**
 * Log in through the login form.
 */
export async function login(page: Page, email: string = TEST_USER.email, password: string = TEST_USER.password) {
    await page.goto('/login');
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', password);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/dashboard|\/choose-team|\/waiting-for-approval/, { timeout: 10000 });
}

/**
 * Log out with the Sign Out button in the sidebar.
 */
export async function logout(page: Page) {
    const logoutButton = page.locator('button:has-text("Logout"), button:has-text("Sign Out"), a:has-text("Logout")').first();
    if (await logoutButton.isVisible()) {
        await logoutButton.click();
        await page.waitForURL(/\/login|\/$/, { timeout: 5000 });
    }
}
