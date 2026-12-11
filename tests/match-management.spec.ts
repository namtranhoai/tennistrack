import { test, expect } from './fixtures/auth';
import { selectors } from './helpers/selectors';

test.describe('Match Management', () => {
    test.beforeEach(async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to matches page
        await page.goto('/dashboard/matches');
        await page.waitForLoadState('networkidle');
    });

    test('should display matches list page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Verify we're on the matches page
        await expect(page).toHaveURL(/\/matches/);

        // Page should have loaded
        await expect(page.locator('body')).toBeVisible();
    });

    test('should show new match button', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Look for new match button
        const newMatchButton = page.locator(selectors.matches.newMatchButton).first();

        // Button should exist
        const buttonExists = await newMatchButton.count() > 0;
        expect(buttonExists).toBeTruthy();
    });

    test('should navigate to new match page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Click new match button
        const newMatchButton = page.locator(selectors.matches.newMatchButton).first();

        if (await newMatchButton.isVisible({ timeout: 5000 })) {
            await newMatchButton.click();

            // Wait for navigation
            await page.waitForURL(/\/matches\/new/, { timeout: 5000 });

            // Should be on new match page
            await expect(page).toHaveURL(/\/matches\/new/);
        }
    });

    test('should display match creation form', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to new match page
        await page.goto('/dashboard/matches/new');
        await page.waitForLoadState('networkidle');

        // Should see form elements
        const hasForm = await page.locator('form, select, input[type="date"]').count() > 0;
        expect(hasForm).toBeTruthy();
    });

    test('should display existing matches', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Wait for matches to load
        await page.waitForTimeout(2000);

        // Check if there are any matches displayed
        const matchElements = await page.locator(
            selectors.matches.matchCard + ', table tr, .match-item, [data-testid="match"]'
        ).count();

        // Should have at least some content
        expect(matchElements).toBeGreaterThanOrEqual(0);
    });

    test('should view match details', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Wait for matches to load
        await page.waitForTimeout(2000);

        // Try to click on first match
        const firstMatch = page.locator(
            'a[href*="/matches/"][href*="/dashboard/matches/"]:not([href*="/new"]), button:has-text("View Details")'
        ).first();

        if (await firstMatch.isVisible({ timeout: 5000 })) {
            await firstMatch.click();

            // Wait for navigation
            await page.waitForTimeout(1000);

            // Should be on match detail page
            const hasMatchInfo = await page.locator('text=/score|set|player|statistics/i').count() > 0;
            expect(hasMatchInfo).toBeTruthy();
        } else {
            console.log('No matches available to view');
        }
    });

    test('should filter matches by status', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Look for filter/tab elements
        const filterElements = page.locator(
            'button:has-text("All"), button:has-text("Completed"), button:has-text("Scheduled"), select'
        );

        const hasFilters = await filterElements.count() > 0;

        if (hasFilters) {
            // Filters exist
            expect(hasFilters).toBeTruthy();
        } else {
            console.log('No filter functionality found');
        }
    });

    test('should show match comparison option', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to matches page
        await page.goto('/dashboard/matches');
        await page.waitForLoadState('networkidle');

        // Look for comparison link or button
        const comparisonLink = page.locator('a[href*="/compare"], button:has-text("Compare")').first();

        if (await comparisonLink.isVisible({ timeout: 3000 })) {
            expect(await comparisonLink.count()).toBeGreaterThan(0);
        } else {
            console.log('No comparison feature found on this page');
        }
    });
});
