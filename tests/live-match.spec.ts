import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/auth';

// The seed data (tests/setup/global-setup.ts) has one in-progress match,
// "Alex Nguyen vs Binh Tran", with set 1 at 2-1.
const MATCH_NAME = 'Alex Nguyen vs Binh Tran';

/** Counter shown between the − and + buttons of one event row. */
function counter(page: Page, label: string) {
    return page.getByRole('button', { name: `Increase ${label}`, exact: true }).locator('xpath=..').locator('span');
}

async function readCounter(page: Page, label: string) {
    return Number(await counter(page, label).innerText());
}

/** Live list -> Continue -> Sets tab: select set 1 -> Stats tab: select the tracked player. */
async function openTrackingPanel(page: Page, player = 'Alex Nguyen') {
    await page.goto('/dashboard/live');
    await page.getByRole('button', { name: 'Continue Live Tracking' }).first().click();
    await page.waitForURL(/\/dashboard\/live\/\d+/);
    await page.getByRole('button', { name: 'Sets', exact: true }).click();
    await page.getByRole('heading', { name: 'Set 1' }).click();
    await page.getByRole('button', { name: 'Stats', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(player) }).click();
    await expect(page.getByRole('button', { name: 'Increase FH Winner' })).toBeVisible();
}

test.describe('Live Match Tracking', () => {
    // These tests change the same match, so run them one after another.
    test.describe.configure({ mode: 'serial' });

    test('should display live matches page', async ({ authenticatedPage: page }) => {
        await page.goto('/dashboard/live');
        await expect(page).toHaveURL(/\/live/);
        await expect(page.getByRole('heading', { name: 'Live Match Tracking' })).toBeVisible();
    });

    test('should show in-progress matches', async ({ authenticatedPage: page }) => {
        await page.goto('/dashboard/live');
        await expect(page.getByRole('heading', { name: MATCH_NAME })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Continue Live Tracking' })).toBeVisible();
    });

    test('should navigate to live match control', async ({ authenticatedPage: page }) => {
        await page.goto('/dashboard/live');
        await page.getByRole('button', { name: 'Continue Live Tracking' }).first().click();
        await page.waitForURL(/\/dashboard\/live\/\d+/);

        await expect(page.getByRole('heading', { name: MATCH_NAME, level: 1 })).toBeVisible();
        for (const tab of ['Match', 'Sets', 'Stats']) {
            await expect(page.getByRole('button', { name: tab, exact: true })).toBeVisible();
        }
    });

    test('should ask for a set before showing stats', async ({ authenticatedPage: page }) => {
        await page.goto('/dashboard/live');
        await page.getByRole('button', { name: 'Continue Live Tracking' }).first().click();
        await page.getByRole('button', { name: 'Stats', exact: true }).click();
        await expect(page.getByText(/select or create a set/i)).toBeVisible();
    });

    test('should display event tap bar in live match', async ({ authenticatedPage: page }) => {
        await openTrackingPanel(page);
        for (const label of ['FH Winner', 'BH Winner', 'FH Unforced Error', 'BH Unforced Error', 'Ace', 'Double Fault']) {
            await expect(page.getByRole('button', { name: `Increase ${label}`, exact: true })).toBeVisible();
        }
    });

    test('should record forehand winner', async ({ authenticatedPage: page }) => {
        await openTrackingPanel(page);
        const before = await readCounter(page, 'FH Winner');
        await page.getByRole('button', { name: 'Increase FH Winner' }).click();
        await expect(counter(page, 'FH Winner')).toHaveText(String(before + 1));
        await expect(page.getByRole('button', { name: 'Decrease FH Winner' })).toBeEnabled();
    });

    test('should record backhand error', async ({ authenticatedPage: page }) => {
        await openTrackingPanel(page);
        const before = await readCounter(page, 'BH Unforced Error');
        await page.getByRole('button', { name: 'Increase BH Unforced Error' }).click();
        await expect(counter(page, 'BH Unforced Error')).toHaveText(String(before + 1));
    });

    test('should record ace', async ({ authenticatedPage: page }) => {
        await openTrackingPanel(page);
        const before = await readCounter(page, 'Ace');
        await page.getByRole('button', { name: 'Increase Ace', exact: true }).click();
        await expect(counter(page, 'Ace')).toHaveText(String(before + 1));
    });

    test('should save match statistics when switching players', async ({ authenticatedPage: page }) => {
        await openTrackingPanel(page);
        const before = await readCounter(page, 'Double Fault');
        await page.getByRole('button', { name: 'Increase Double Fault' }).click();
        await expect(counter(page, 'Double Fault')).toHaveText(String(before + 1));

        // Switching player saves the stats; reloading the page must still show them.
        await page.getByRole('button', { name: /Binh Tran/ }).click();
        await page.waitForLoadState('networkidle');
        await openTrackingPanel(page);
        await expect(counter(page, 'Double Fault')).toHaveText(String(before + 1));
    });
});
