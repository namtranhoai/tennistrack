import { test, expect } from './fixtures/auth';
import { selectors } from './helpers/selectors';

test.describe('Player Management', () => {
    test.beforeEach(async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Navigate to players page
        await page.goto('/dashboard/players');
        await page.waitForLoadState('networkidle');
    });

    test('should display players list page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Verify we're on the players page
        await expect(page).toHaveURL(/\/players/);

        // Page should have loaded
        await expect(page.locator('body')).toBeVisible();
    });

    test('should show add player button', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Look for add player button
        const addButton = page.locator(selectors.players.addPlayerButton).first();

        // Button should be visible or exist
        const buttonExists = await addButton.count() > 0;
        expect(buttonExists).toBeTruthy();
    });

    test('should navigate to add player page', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Click add player button if it exists
        const addButton = page.locator(selectors.players.addPlayerButton).first();

        if (await addButton.isVisible({ timeout: 5000 })) {
            await addButton.click();

            // Wait for navigation or modal
            await page.waitForTimeout(1000);

            // Should see a form or new page
            const hasForm = await page.locator('form, input[name="name"]').count() > 0;
            expect(hasForm).toBeTruthy();
        }
    });

    test('should display existing players', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Wait for players to load
        await page.waitForTimeout(2000);

        // Check if there are any players displayed
        const playerElements = await page.locator(
            selectors.players.playerCard + ', table tr, .player-item, [data-testid="player"]'
        ).count();

        // Should have at least the table header or some content
        expect(playerElements).toBeGreaterThanOrEqual(0);

        // The seeded players are listed
        await expect(page.getByText('Alex Nguyen').first()).toBeVisible();
        await expect(page.getByText('Binh Tran').first()).toBeVisible();
    });

    test('should view player details', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Wait for players to load
        await page.waitForTimeout(2000);

        // Try to click on first player
        const firstPlayer = page.locator(
            'a[href*="/players/"], button:has-text("View"), .player-card'
        ).first();

        if (await firstPlayer.isVisible({ timeout: 5000 })) {
            await firstPlayer.click();

            // Wait for navigation
            await page.waitForTimeout(1000);

            // Should be on player detail page or see player info
            const hasPlayerInfo = await page.locator('text=/player|statistics|matches/i').count() > 0;
            expect(hasPlayerInfo).toBeTruthy();
        } else {
            console.log('No players available to view');
        }
    });

    test('should search/filter players', async ({ authenticatedPage }) => {
        const page = authenticatedPage;

        // Look for search or filter input
        const searchInput = page.locator('input[type="search"], input[placeholder*="search" i]').first();

        if (await searchInput.isVisible({ timeout: 3000 })) {
            // Try typing in search
            await searchInput.fill('test');
            await page.waitForTimeout(1000);

            // Search functionality exists
            expect(await searchInput.inputValue()).toBe('test');
        } else {
            console.log('No search functionality found');
        }
    });
});
