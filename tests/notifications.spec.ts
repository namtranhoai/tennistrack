import { test, expect } from './fixtures/auth';

test.describe('Notifications', () => {
    test('admin is told about a join request through the bell, and can open it', async ({ authenticatedPage }) => {
        const page = authenticatedPage;
        // The seeded pending request (E2E Pending) creates a notification for the team admin.
        await expect
            .poll(async () => {
                const res = await page.request.get('/api/notifications?limit=50');
                const items = (await res.json()).data.items as { type: string }[];
                return items.some(i => i.type === 'join_request');
            }, { timeout: 20000 })
            .toBe(true);

        await page.goto('/dashboard');
        const bell = page.getByRole('button', { name: /^Notifications, \d+ unread$/ }).first();
        await expect(bell).toBeVisible();
        await bell.click();
        const panel = page.getByRole('dialog', { name: 'Notifications' });
        await expect(panel.getByText('E2E Pending asked to join E2E Team')).toBeVisible();
        await panel.getByText('E2E Pending asked to join E2E Team').click();
        await expect(page).toHaveURL(/\/dashboard\/team\/admin$/);
    });

    test('notifications page lists them and marks all as read', async ({ authenticatedPage }) => {
        const page = authenticatedPage;
        await expect
            .poll(async () => ((await (await page.request.get('/api/notifications')).json()).data.items as unknown[]).length, { timeout: 20000 })
            .toBeGreaterThan(0);
        await page.goto('/dashboard/notifications');
        await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
        await expect(page.getByText(/asked to join E2E Team/).first()).toBeVisible();
        const markAll = page.getByRole('button', { name: 'Mark all read' });
        if (await markAll.isEnabled()) await markAll.click();
        await expect(page.getByText('All caught up')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Notifications', exact: true }).first()).toBeVisible();
    });

    test('settings: choices are saved, and the page explains the player link', async ({ authenticatedPage }) => {
        const page = authenticatedPage;
        await page.goto('/dashboard/settings/notifications');
        await expect(page.getByRole('heading', { name: 'Notification settings' })).toBeVisible();
        await expect(page.getByText("Your account isn't linked to a player")).toBeVisible();
        await expect(page.getByRole('link', { name: 'My Profile' }).last()).toHaveAttribute('href', '/dashboard/me');
        const rankEmail = page.getByRole('switch', { name: 'Ranking changes by email' });
        await expect(rankEmail).toHaveAttribute('aria-checked', 'false');
        await rankEmail.click();
        await expect(rankEmail).toHaveAttribute('aria-checked', 'true');
        await page.waitForTimeout(300);
        await page.reload();
        await expect(page.getByRole('switch', { name: 'Ranking changes by email' })).toHaveAttribute('aria-checked', 'true');
        await page.getByRole('switch', { name: 'Ranking changes by email' }).click();
        await expect(page.getByRole('switch', { name: 'Weekly summary by email' })).toHaveAttribute('aria-checked', 'true');
        // The preview of the weekly summary opens as a page of its own
        const res = await page.request.get('/api/notifications/digest/preview?period=week');
        expect(res.status()).toBe(200);
        expect(await res.text()).toContain('Around E2E Team');
    });
});
