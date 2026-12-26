import { test, expect, type Page } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

test.describe('Club sessions', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates accounts; local test database only');

    test('an admin plans a weekly session; a member signs up, waits for a spot and sees a cancelled date', async ({ page: admin, browser }) => {
        const api = admin.request;
        const ok = async (res: { ok(): boolean; json(): Promise<any>; status(): number }) => {
            const json = await res.json();
            expect(res.ok(), JSON.stringify(json)).toBe(true);
            return json;
        };
        const me = (await ok(await api.get('/api/auth/me'))).user;
        const teamId = (await ok(await api.post('/api/query', { data: { table: 'team_members', action: 'select', select: 'team_id', filters: [{ column: 'user_id', op: 'eq', value: me.id }] } }))).data[0].team_id;
        const stamp = Date.now() % 100000;
        const title = `Club night ${stamp}`;
        const players = (await ok(await api.post('/api/query', {
            data: { table: 'players', action: 'insert', returning: true, values: [{ full_name: `Session Member ${stamp}`, team_id: teamId }, { full_name: `Session Guest ${stamp}`, team_id: teamId }] },
        }))).data;

        // A viewer: signing up is about yourself, so it does not need edit rights
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
        const member = await context.newPage();
        const account = await ok(await member.request.post('/api/auth/signup', { data: { email: `session-${stamp}@tennistrack.test`, password: 'secret123', full_name: 'Session Viewer' } }));
        const request = (await ok(await member.request.post('/api/query', {
            data: { table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: account.user.id, role: 'member', status: 'pending' }, returning: true, single: 'one' },
        }))).data;
        await ok(await api.patch(`/api/teams/${teamId}/members/${request.id}`, { data: { status: 'approved' } }));
        await ok(await api.patch(`/api/teams/${teamId}/members/${request.id}`, { data: { role: 'viewer' } }));

        const card = (page: Page) => page.getByRole('article', { name: new RegExp(title) }).first();

        await admin.goto('/dashboard/sessions');
        await admin.getByRole('button', { name: 'New weekly session' }).click();
        await admin.getByLabel('Name', { exact: true }).fill(title);
        const inTwoDays = new Date();
        inTwoDays.setDate(inTwoDays.getDate() + 2);
        await admin.getByLabel('Every').selectOption(String(inTwoDays.getDay() || 7));
        await admin.getByLabel('Spots').fill('1');
        await admin.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(admin.getByRole('article', { name: new RegExp(title) })).toHaveCount(4);
        await expect(card(admin).getByText('0 of 1 spots taken')).toBeVisible();

        // The admin gives the only spot to someone without an account
        await card(admin).getByRole('button', { name: 'People and settings' }).click();
        await card(admin).getByLabel('Add a player').selectOption({ label: `Session Guest ${stamp}` });
        await expect(card(admin).getByText('Coming (1)')).toBeVisible();

        // The member first says who they are, then joins the waiting list
        await member.goto('/dashboard/sessions');
        await expect(member.getByRole('button', { name: 'New weekly session' })).toHaveCount(0);
        await expect(card(member).getByText('To sign up, first choose which player you are.')).toBeVisible();
        await ok(await member.request.post(`/api/players/${players[0].player_id}/claim`));
        await member.reload();
        await card(member).getByRole('button', { name: 'Join waiting list' }).click();
        await expect(card(member).getByText('You are number 1 on the waiting list.')).toBeVisible();

        // A freed spot goes to them
        await card(admin).getByRole('button', { name: `Remove Session Guest ${stamp}` }).click();
        await expect(card(admin).getByText('Coming (1)')).toBeVisible();
        await member.reload();
        await expect(card(member).getByText('You are coming.')).toBeVisible();
        await expect(card(member).getByRole('button', { name: 'Coming', exact: true })).toHaveAttribute('aria-pressed', 'true');

        // This one date is cancelled
        await card(admin).getByRole('button', { name: 'Cancel this date' }).click();
        await card(admin).getByLabel(/^Reason/).fill('Courts closed');
        await card(admin).getByRole('button', { name: 'Cancel this date' }).click();
        await expect(card(admin).getByText('Cancelled: Courts closed')).toBeVisible();
        await member.goto('/dashboard');
        await expect(member.getByRole('heading', { name: 'Next session' })).toBeVisible();
        await expect(card(member).getByText('Cancelled: Courts closed')).toBeVisible();

        // Stopping the series removes every coming date
        admin.once('dialog', d => void d.accept());
        await admin.getByRole('button', { name: `Stop ${title}` }).click();
        await expect(admin.getByRole('article', { name: new RegExp(title) })).toHaveCount(0);
        await context.close();
    });
});
