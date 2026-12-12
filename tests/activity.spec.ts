import { test, expect } from './fixtures/auth';

test.describe('Activity log', () => {
    test('admin sees the Activity page with their own visits', async ({ authenticatedPage }) => {
        const page = authenticatedPage;
        await page.goto('/dashboard/rankings');
        await page.getByRole('link', { name: 'Activity' }).first().click();
        await expect(page).toHaveURL(/\/dashboard\/activity$/);
        await expect(page.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();

        const list = page.getByTestId('activity-list');
        await expect(list.getByText('Viewed Rankings').first()).toBeVisible();
        await expect(list.getByText('Admin').first()).toBeVisible();

        // Filter to page views by guests only: the list shows only guest rows (or none).
        await page.getByLabel('Who').selectOption('guest');
        await expect(list.getByText('Admin')).toHaveCount(0);
    });

    test.describe('signed out', () => {
        test.use({ storageState: { cookies: [], origins: [] } });

        test('a guest visit is recorded with an anonymous visitor cookie', async ({ page, context }) => {
            await page.goto('/login');
            await expect.poll(async () => (await context.cookies()).some(c => c.name === 'tt_vid')).toBe(true);
            const res = await page.request.get('/api/activity');
            expect(res.status()).toBe(401);
        });
    });
});
