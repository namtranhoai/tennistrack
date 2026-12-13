import { test, expect } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

/**
 * Team admin adds a new account as a Viewer, hands over the temporary password,
 * and the new person must choose their own password before seeing the read-only app.
 */
test.describe('Team member admin', () => {
    // Creates real accounts: only against the throwaway local database.
    test.skip(!!EXTERNAL_BASE_URL, 'creates accounts; local test database only');

    test('add a viewer with a temporary password, who must change it', async ({ page, browser }) => {
        const email = `viewer-${Date.now()}@tennistrack.test`;

        await page.goto('/dashboard/team/admin');
        await page.getByRole('button', { name: 'Add member' }).click();
        const form = page.getByRole('form', { name: 'Add member' });
        await form.getByLabel('Email').fill(email);
        await form.getByLabel('Name').fill('E2E Viewer');
        await form.getByLabel('Role').selectOption('viewer');
        await form.getByRole('button', { name: 'Add to team' }).click();

        const temp = (await page.getByTestId('temp-password').textContent())?.trim() ?? '';
        expect(temp.length).toBeGreaterThanOrEqual(8);
        await page.getByRole('button', { name: 'Done' }).click();
        const row = page.locator('[data-testid="team-member"]', { hasText: email });
        await expect(row).toContainText('Temporary password');
        await expect(row.getByLabel('Role of E2E Viewer')).toHaveValue('viewer');

        // The new person signs in with the temporary password in a fresh browser
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        const viewer = await ctx.newPage();
        await viewer.goto('/login');
        await viewer.fill('input[type="email"]', email);
        await viewer.fill('input[type="password"]', temp);
        await viewer.click('button[type="submit"]');
        await expect(viewer).toHaveURL(/\/change-password/);
        await expect(viewer.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();

        // Can't skip it by going to the dashboard
        await viewer.goto('/dashboard');
        await expect(viewer).toHaveURL(/\/change-password/);

        await viewer.getByLabel('Temporary password').fill(temp);
        await viewer.getByLabel('New password', { exact: true }).fill('viewer-own-pass');
        await viewer.getByLabel('Confirm new password').fill('viewer-own-pass');
        await viewer.getByRole('button', { name: 'Save new password' }).click();
        await expect(viewer).toHaveURL(/\/dashboard$/);

        // Viewer: can see data, has no add/edit controls
        await viewer.goto('/dashboard/players');
        await expect(viewer.getByText('Alex Nguyen').first()).toBeVisible();
        await expect(viewer.getByRole('button', { name: 'Add Player' })).toHaveCount(0);
        await expect(viewer.getByRole('link', { name: 'Enter a result' })).toHaveCount(0);
        await viewer.goto('/dashboard/matches/new');
        await expect(viewer.getByText('View only')).toBeVisible();
        await ctx.close();

        // Back on the admin page the temporary-password flag is gone
        await page.reload();
        await expect(page.locator('[data-testid="team-member"]', { hasText: email })).not.toContainText('Temporary password');
    });

    test('reset password shows a new temporary password once', async ({ page }) => {
        await page.goto('/dashboard/team/admin');
        // Use a throwaway account so other tests' seeded users keep their passwords
        const email = `reset-${Date.now()}@tennistrack.test`;
        await page.getByRole('button', { name: 'Add member' }).click();
        const form = page.getByRole('form', { name: 'Add member' });
        await form.getByLabel('Email').fill(email);
        await form.getByRole('button', { name: 'Add to team' }).click();
        const first = (await page.getByTestId('temp-password').textContent())?.trim();
        await page.getByRole('button', { name: 'Done' }).click();

        const row = page.locator('[data-testid="team-member"]', { hasText: email });
        await row.getByRole('button', { name: 'Reset password' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Reset password' }).click();
        const second = (await page.getByTestId('temp-password').textContent())?.trim();
        expect(second).toBeTruthy();
        expect(second).not.toBe(first);
    });
});

test.describe('Password reset pages', () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test('a bad reset link is refused', async ({ page }) => {
        await page.goto('/reset-password?token=' + 'x'.repeat(43));
        await page.getByLabel('New password', { exact: true }).fill('whatever1');
        await page.getByLabel('Confirm new password').fill('whatever1');
        await page.getByRole('button', { name: 'Save new password' }).click();
        await expect(page.getByRole('alert')).toContainText('invalid or has expired');
        await expect(page.getByRole('link', { name: 'Get a new link' })).toBeVisible();
    });
});

test.describe('Team admin adds an existing account', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates accounts; local test database only');

    test('add an existing account that is in no team', async ({ page, browser }) => {
        const email = `solo-${Date.now()}@tennistrack.test`;
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        expect((await ctx.request.post('/api/auth/signup', { data: { email, password: 'solo-pass-1', full_name: 'E2E Solo' } })).ok()).toBe(true);
        await ctx.close();

        await page.goto('/dashboard/team/admin');
        await page.getByRole('button', { name: 'Add member' }).click();
        const form = page.getByRole('form', { name: 'Add member' });
        await form.getByLabel('Email').fill(email);
        await form.getByRole('button', { name: 'Add to team' }).click();
        await expect(page.getByRole('status')).toContainText('was added to the team');
        const row = page.locator('[data-testid="team-member"]', { hasText: email });
        await expect(row).toContainText('Not signed in yet');
        await expect(row.getByRole('button', { name: 'Reset password' })).toBeDisabled();
    });
});
