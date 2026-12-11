import { test, expect } from '@playwright/test';
import { login, TEST_USER } from './fixtures/auth';
import { selectors } from './helpers/selectors';

test.describe('Authentication', () => {
    // These tests start signed out
    test.use({ storageState: { cookies: [], origins: [] } });

    test.beforeEach(async ({ page }) => {
        // Start from the home page
        await page.goto('/');
    });

    test('should login with valid credentials', async ({ page }) => {
        // Navigate to login page
        await page.goto('/login');

        // Verify we're on the login page
        await expect(page).toHaveURL(/\/login/);

        // Fill in credentials
        await page.fill(selectors.auth.emailInput, TEST_USER.email);
        await page.fill(selectors.auth.passwordInput, TEST_USER.password);

        // Submit the form
        await page.click(selectors.auth.loginButton);

        // Wait for navigation after login
        await page.waitForURL(/\/dashboard|\/choose-team|\/waiting-for-approval/, { timeout: 10000 });

        // Verify successful login by checking URL
        const currentUrl = page.url();
        expect(
            currentUrl.includes('/dashboard') ||
            currentUrl.includes('/choose-team') ||
            currentUrl.includes('/waiting-for-approval')
        ).toBeTruthy();
    });

    test('should show error with invalid credentials', async ({ page }) => {
        await page.goto('/login');

        // Fill in invalid credentials
        await page.fill(selectors.auth.emailInput, 'invalid@example.com');
        await page.fill(selectors.auth.passwordInput, 'wrongpassword');

        // Submit the form
        await page.click(selectors.auth.loginButton);

        // Should show the error and stay on the login page
        await expect(page.getByText(/invalid login credentials/i)).toBeVisible();
        expect(page.url()).toContain('/login');
    });

    test('should logout successfully', async ({ page }) => {
        // Login first
        await login(page);

        // Ensure we're logged in
        await page.waitForURL(/\/dashboard|\/choose-team/, { timeout: 10000 });

        // Sign Out is in the sidebar
        const logoutBtn = page.locator(selectors.auth.logoutButton).first();
        await expect(logoutBtn).toBeVisible();
        await logoutBtn.click();

        // Should redirect to login or home page, and the dashboard should be closed again
        await expect(page).toHaveURL(/\/login$|:\d+\/$/, { timeout: 5000 });
        await page.goto('/dashboard');
        await expect(page).toHaveURL(/\/login$/, { timeout: 5000 });
    });

    test('should redirect to login when accessing protected route', async ({ page }) => {
        // Try to access dashboard without logging in
        await page.goto('/dashboard');

        // Should redirect to login
        await expect(page).toHaveURL(/\/login$/, { timeout: 5000 });
    });

    test('should navigate to signup page', async ({ page }) => {
        await page.goto('/signup');

        // Verify we're on the signup page
        await expect(page).toHaveURL(/\/signup/);

        // Check for signup form elements
        await expect(page.locator(selectors.auth.emailInput)).toBeVisible();
        await expect(page.locator(selectors.auth.passwordInput)).toBeVisible();
    });
});
