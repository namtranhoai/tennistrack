import { test, expect, type Page } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

test.describe('Club sessions', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates accounts; local test database only');
    // One after the other: both plan sessions for the same team, and the dashboard shows the first
    test.describe.configure({ mode: 'default' });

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

    test('on the day an admin takes attendance, makes pairs and enters a result', async ({ page: admin, browser }) => {
        const api = admin.request;
        const ok = async (res: { ok(): boolean; json(): Promise<any> }) => {
            const json = await res.json();
            expect(res.ok(), JSON.stringify(json)).toBe(true);
            return json.data;
        };
        const { user } = await (await api.get('/api/auth/me')).json();
        const [{ team_id: teamId }] = await ok(await api.post('/api/query', { data: { table: 'team_members', action: 'select', select: 'team_id', filters: [{ column: 'user_id', op: 'eq', value: user.id }] } }));
        const stamp = Date.now() % 100000;
        const title = `Pairs night ${stamp}`;
        const names = ['Ann', 'Ben', 'Cat', 'Dov', 'Eli'].map(n => `${n} ${stamp}`);
        const players = await ok(await api.post('/api/query', { data: { table: 'players', action: 'insert', returning: true, values: names.map(full_name => ({ full_name, team_id: teamId })) } }));

        // Today where the club is (the API's time zone), until just before midnight
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Regina' }).format(new Date());
        const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
        const series = await ok(await api.post(`/api/teams/${teamId}/session-series`, {
            data: { title, weekday, start_time: '23:58', end_time: '23:59', location: 'Court Club', capacity: null, notes: null, starts_on: today, ends_on: null },
        }));
        const { sessions } = await ok(await api.get(`/api/teams/${teamId}/sessions`));
        const session = sessions.find((s: any) => s.series_id === series.id);
        for (const p of players.slice(0, 4)) await ok(await api.put(`/api/sessions/${session.id}/rsvp`, { data: { status: 'going', player_id: p.player_id } }));

        // A member says on their phone that they are there; the admin's list follows
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
        const member = await context.newPage();
        const account = await member.request.post('/api/auth/signup', { data: { email: `here-${stamp}@tennistrack.test`, password: 'secret123', full_name: 'Here Member' } });
        const { user: memberUser } = await account.json();
        const request = await ok(await member.request.post('/api/query', {
            data: { table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: memberUser.id, role: 'member', status: 'pending' }, returning: true, single: 'one' },
        }));
        await ok(await api.patch(`/api/teams/${teamId}/members/${request.id}`, { data: { status: 'approved' } }));
        await ok(await member.request.post(`/api/players/${players[0].player_id}/claim`));
        await member.goto('/dashboard');
        const own = member.getByRole('article', { name: `${title} ${today}` });
        await own.getByRole('button', { name: 'I\'m here' }).click();
        await expect(own.getByText('You are marked as present.')).toBeVisible();
        await member.goto('/dashboard/sessions');
        await expect(own.getByText('You are marked as present.')).toBeVisible();
        await expect(own.getByRole('heading', { name: 'Attendance' })).toHaveCount(0);

        await admin.goto('/dashboard/sessions');
        const card = admin.getByRole('article', { name: `${title} ${today}` });
        await expect(card.getByText('1 of 4 present')).toBeVisible();
        await expect(card.getByRole('button', { name: names[0] })).toHaveAttribute('aria-pressed', 'true');
        await own.getByRole('button', { name: 'Undo' }).click();
        await expect(own.getByRole('button', { name: 'I\'m here' })).toBeVisible();
        await context.close();
        await admin.reload();
        await expect(admin.getByRole('article', { name: new RegExp(title) }).nth(1).getByText('Attendance')).toHaveCount(0);
        await expect(card.getByText('Nobody is marked present yet, so from the 4 people with a spot.')).toBeVisible();
        await card.getByRole('button', { name: names[0] }).click();
        await expect(card.getByRole('button', { name: names[0] })).toHaveAttribute('aria-pressed', 'true');
        await card.getByRole('button', { name: 'Everyone is here' }).click();
        await expect(card.getByText('4 of 4 present')).toBeVisible();
        await card.getByLabel('Came without signing up').selectOption({ label: names[4] });
        await expect(card.getByText('5 of 5 present')).toBeVisible();

        await card.getByLabel('Courts').fill('1');
        await card.getByRole('button', { name: 'Make round 1' }).click();
        const round = card.getByRole('region', { name: 'Round 1' });
        await expect(round.getByText('Resting:')).toBeVisible();

        // The person resting takes someone's place
        const people = round.getByRole('button', { name: new RegExp(`${stamp}$`) });
        await expect(people).toHaveCount(5);
        const before = await people.allTextContents();
        await people.nth(4).click();
        await expect(round.getByText('Now tap who to swap with.')).toBeVisible();
        await people.nth(0).click();
        await expect(people).toHaveText([before[4], before[1], before[2], before[3], before[0]]);

        // The game opens filled in, and its result comes back to the round
        await round.getByRole('link', { name: 'Enter result' }).click();
        await expect(admin.getByRole('heading', { name: 'Quick Result' })).toBeVisible();
        await admin.getByLabel(/^Score/).fill('6-4 6-2');
        await admin.getByRole('button', { name: 'Save result' }).click();
        await expect(admin).toHaveURL(/\/dashboard\/sessions$/);
        await expect(round.getByRole('link', { name: '6-4 6-2' })).toBeVisible();
        await expect(round.getByText('Won')).toHaveCount(1);
        await expect(round.getByRole('button')).toHaveCount(0);

        // Next round: who rested plays
        await card.getByRole('button', { name: 'Make round 2' }).click();
        const second = card.getByRole('region', { name: 'Round 2' });
        await expect(second.getByRole('button', { name: before[0] })).toBeVisible();
        await second.getByRole('button', { name: 'Remove round 2' }).click();
        await expect(second).toHaveCount(0);
        await ok(await api.delete(`/api/session-series/${series.id}`));
    });
});
