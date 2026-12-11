import { test, expect } from './fixtures/auth';
import { selectors } from './helpers/selectors';

test.describe('Team Management', () => {
    test('should display team selection page after login', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // After login, user might be on choose-team, dashboard, or waiting-for-approval
        const currentUrl = page.url();

        expect(
            currentUrl.includes('/dashboard') ||
            currentUrl.includes('/choose-team') ||
            currentUrl.includes('/waiting-for-approval')
        ).toBeTruthy();
    });

    test('should send a user who already has a team from choose-team to the dashboard', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // The seeded test user is an approved admin of "E2E Team",
        // so the choose-team page redirects to the dashboard.
        await page.goto('/choose-team');
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(page.getByText('E2E Team').first()).toBeVisible();
    });

    test('should access team admin page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Ensure we're on dashboard
        if (!page.url().includes('/dashboard')) {
            await page.goto('/dashboard');
        }

        // Try to navigate to team admin
        await page.goto('/dashboard/team/admin');

        // Wait for page to load
        await page.waitForLoadState('networkidle');

        // Verify we're on team admin page
        await expect(page).toHaveURL(/\/team\/admin/);
    });

    test('should display team members in admin page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to team admin page
        await page.goto('/dashboard/team/admin');
        await page.waitForLoadState('networkidle');

        // Look for team member elements
        const hasMemberElements = await page.locator('[data-testid="team-member"], .member, table tr').count() > 0;

        // Should have some team-related content
        expect(hasMemberElements).toBeTruthy();
    });

    test('should show pending requests section in admin page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to team admin page
        await page.goto('/dashboard/team/admin');
        await page.waitForLoadState('networkidle');

        // Check for pending requests section
        const pendingSection = page.locator('text=/pending|request/i').first();

        // Section should exist, with the seeded join request in it
        const sectionExists = await pendingSection.count() > 0;
        expect(sectionExists).toBeTruthy();
        await expect(page.getByText('E2E Pending').first()).toBeVisible();
    });

    test('should display active members section', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to team admin page
        await page.goto('/dashboard/team/admin');
        await page.waitForLoadState('networkidle');

        // Check for active members section
        const activeMembersHeading = page.locator('text=/active members/i');
        await expect(activeMembersHeading).toBeVisible();
    });

    test('should show member details in table', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to team admin page
        await page.goto('/dashboard/team/admin');
        await page.waitForLoadState('networkidle');

        // Check if there are team members displayed
        const memberRows = page.locator('[data-testid="team-member"]');
        const memberCount = await memberRows.count();

        if (memberCount > 0) {
            // Verify table headers exist
            await expect(page.locator('text=/member/i').first()).toBeVisible();
            await expect(page.locator('text=/role/i').first()).toBeVisible();
            await expect(page.locator('text=/joined/i').first()).toBeVisible();
        }
    });

    test('should show deactivate button for non-admin members', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to team admin page
        await page.goto('/dashboard/team/admin');
        await page.waitForLoadState('networkidle');

        // Look for deactivate buttons (should exist for non-admin members)
        const deactivateButtons = page.locator('button:has-text("Deactivate")');
        const buttonCount = await deactivateButtons.count();

        // The seeded team has one non-admin member ("E2E Member")
        expect(buttonCount).toBeGreaterThan(0);
    });

    test('should show confirmation dialog when deactivating member', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to team admin page
        await page.goto('/dashboard/team/admin');
        await page.waitForLoadState('networkidle');

        // Try to find and click a deactivate button
        const deactivateButton = page.locator('button:has-text("Deactivate")').first();
        const buttonExists = await deactivateButton.count() > 0;

        if (buttonExists) {
            await deactivateButton.click();

            // Check for confirmation dialog
            const confirmDialog = page.locator('text=/confirm.*deactivation/i');
            await expect(confirmDialog).toBeVisible({ timeout: 2000 });

            // Close the dialog
            const cancelButton = page.locator('button:has-text("Cancel")');
            await cancelButton.click();
        }
    });
});

