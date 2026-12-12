import { test, expect } from '@playwright/test';
import { EXTERNAL_BASE_URL, TEST_USER } from './setup/env';

/**
 * System admin (SYSTEM_ADMIN_EMAILS, set to e2e-system@tennistrack.test by
 * tests/setup/start-api.mjs) sees every team and account, without being in a team.
 */
test.describe('System admin', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'needs SYSTEM_ADMIN_EMAILS on the server; local test database only');

    test('sees all teams and accounts, resets a password, locks and unlocks', async ({ browser }) => {
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        const page = await ctx.newPage();
        const email = 'e2e-system@tennistrack.test';
        const login = await page.request.post('/api/auth/login', { data: { email, password: TEST_USER.password } });
        if (!login.ok()) {
            const signup = await page.request.post('/api/auth/signup', { data: { email, password: TEST_USER.password, full_name: 'E2E System' } });
            expect(signup.ok()).toBe(true);
        }

        // No team of their own: the team chooser offers the console
        await page.goto('/choose-team');
        await page.getByRole('link', { name: /open the System Admin console/ }).click();
        await expect(page).toHaveURL(/\/system$/);
        await expect(page.getByRole('heading', { name: 'Teams' })).toBeVisible();
        const team = page.getByTestId('system-team').filter({ hasText: 'E2E Team' });
        await expect(team).toBeVisible();

        // Manage that team's members
        await team.getByRole('link', { name: 'Members' }).click();
        await expect(page.getByRole('heading', { name: 'E2E Team' })).toBeVisible();
        await expect(page.getByText('as system admin')).toBeVisible();
        await expect(page.getByTestId('team-member').filter({ hasText: 'E2E Member' })).toBeVisible();

        // Accounts: the pending person (no team admin action yet) gets a new password
        await page.getByRole('link', { name: 'Accounts' }).click();
        await page.getByLabel('Search accounts').fill('e2e-pending');
        await page.getByLabel('Search accounts').press('Enter');
        const row = page.getByTestId('system-account').filter({ hasText: 'e2e-pending@tennistrack.test' });
        await expect(row).toContainText('Waiting for approval');
        await row.getByRole('button', { name: 'Reset password' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Reset password' }).click();
        const temp = (await page.getByTestId('temp-password').textContent())?.trim() ?? '';
        expect(temp.length).toBeGreaterThanOrEqual(8);
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(row).toContainText('Temporary password');

        // Lock: sign-in is refused; unlock lifts it
        await row.getByRole('button', { name: 'Lock' }).click();
        await page.getByRole('dialog').getByLabel(/Reason/).fill('E2E check');
        await page.getByRole('dialog').getByRole('button', { name: 'Lock account' }).click();
        await expect(row).toContainText('Locked');
        const refused = await ctx.request.fetch('/api/auth/login', {
            method: 'POST',
            data: { email: 'e2e-pending@tennistrack.test', password: temp },
            headers: { cookie: '' },
        });
        expect(refused.status()).toBe(403);
        await row.getByRole('button', { name: 'Unlock' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Unlock' }).click();
        await expect(row).not.toContainText('Locked');

        await ctx.close();
    });

    test('adds an account without a team straight into a team', async ({ browser }) => {
        const loner = `loner-${Date.now()}@tennistrack.test`;
        const lonerCtx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        expect((await lonerCtx.request.post('/api/auth/signup', { data: { email: loner, password: TEST_USER.password, full_name: 'E2E Loner' } })).ok()).toBe(true);
        await lonerCtx.close();

        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        const page = await ctx.newPage();
        const email = 'e2e-system@tennistrack.test';
        const login = await page.request.post('/api/auth/login', { data: { email, password: TEST_USER.password } });
        if (!login.ok()) {
            expect((await page.request.post('/api/auth/signup', { data: { email, password: TEST_USER.password, full_name: 'E2E System' } })).ok()).toBe(true);
        }
        await page.goto('/system/accounts?filter=no_team');
        const row = page.getByTestId('system-account').filter({ hasText: loner });
        await expect(row).toContainText('No team');
        await row.getByRole('button', { name: 'Add to team' }).click();
        const dialog = page.getByRole('dialog', { name: 'Add to team' });
        await dialog.getByLabel('Team').selectOption({ label: 'E2E Team' });
        await dialog.getByLabel('Role').selectOption('viewer');
        await dialog.getByRole('button', { name: 'Add to team' }).click();
        await expect(page.getByRole('status')).toContainText('was added to E2E Team as Viewer');
        await page.getByLabel('Show').selectOption('');
        await expect(page.getByTestId('system-account').filter({ hasText: loner })).toContainText('E2E Team');
        await ctx.close();
    });

    test('a team admin cannot open the console', async ({ page }) => {
        await page.goto('/system');
        await expect(page.getByText('Only system admins can open this page')).toBeVisible();
        await page.goto('/dashboard');
        await expect(page.getByRole('link', { name: 'System Admin' })).toHaveCount(0);
    });
});
