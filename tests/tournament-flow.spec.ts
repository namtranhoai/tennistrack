import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

/** Nothing may stick out sideways on a phone. */
async function expectFitsPhone(page: Page) {
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, `${page.url()} is wider than the screen`).toBeLessThanOrEqual(0);
}

/** A signed-in organiser with a team of their own, so the other tests do not see these matches. */
async function organiser(browser: Browser): Promise<Page> {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const post = async (path: string, data: unknown) => {
        // Sign-ups are limited per address: use one that no other test uses
        const res = await ctx.request.post(path, { data, headers: { 'x-forwarded-for': '10.7.7.7' } });
        expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
        return res.json();
    };
    const { user } = await post('/api/auth/signup', { email: `e2e-organiser-${Date.now()}@tennistrack.test`, password: 'e2e-local-only', full_name: 'E2E Organiser' });
    const team = (await post('/api/query', { table: 'teams', action: 'insert', values: { name: 'E2E Organisers', created_by: user.id }, returning: true, select: '*', single: 'one' })).data;
    await post('/api/query', { table: 'team_members', action: 'insert', values: { team_id: team.id, user_id: user.id, role: 'admin', status: 'approved' } });
    return ctx.newPage();
}

async function addEntries(api: APIRequestContext, tournamentId: number, eventId: number, names: string[][]) {
    for (const [a, b] of names) {
        const res = await api.post(`/api/tournaments/${tournamentId}/entries`, { data: { event_id: eventId, player1: { name: a }, player2: b ? { name: b } : null } });
        expect(res.ok(), await res.text()).toBe(true);
    }
}

test.describe('Running a tournament', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates data; local test database only');

    test('from public registration to published results', async ({ browser }) => {
        test.setTimeout(150_000);
        const page = await organiser(browser);
        page.on('dialog', d => d.accept());
        const name = `Flow Open ${Date.now()}`;

        // ----- Set up: two events, registration open, public link -----
        await page.goto('/dashboard/tournaments/new');
        await page.getByLabel('Name', { exact: true }).fill(name);
        await page.getByRole('button', { name: 'Open singles' }).click();
        await page.getByRole('button', { name: 'Open doubles' }).click();
        await page.getByRole('button', { name: 'Edit Open singles' }).click();
        await page.getByRole('button', { name: /^Knockout/ }).click();
        await page.getByLabel(/^Places/).fill('4');
        await page.getByLabel(/^Entry fee/).fill('$20');
        await page.getByRole('button', { name: 'Save event' }).click();
        await expect(page.getByTestId('new-event-Open singles')).toContainText('Knockout');
        await page.getByRole('button', { name: 'Create tournament' }).click();
        await expect(page).toHaveURL(/\/tournaments\/\d+\?tab=entries/);
        const id = Number(page.url().match(/tournaments\/(\d+)/)![1]);
        await expect(page.getByTestId('registration-settings')).toContainText('Registration is open');

        const query = async (table: string, select: string, column: string) =>
            (await (await page.request.post('/api/query', { data: { table, action: 'select', select, filters: [{ column, op: 'eq', value: id }] } })).json()).data;
        const token = (await query('tournaments', 'public_token', 'id'))[0].public_token;
        const events: { id: number; name: string }[] = await query('tournament_events', 'id, name', 'tournament_id');
        const eventId = (n: string) => events.find(e => e.name === n)!.id;

        // ----- A visitor without an account signs up on a phone -----
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 } });
        const visitor = await ctx.newPage();
        visitor.on('dialog', d => d.accept());
        await visitor.goto(`/t/${token}`);
        const form = visitor.getByTestId('register-form');
        await form.getByText('Open singles').click();
        await form.getByLabel('Your full name').fill('Vera Visitor');
        await form.getByRole('button', { name: 'Register' }).click();
        await expect(form.getByRole('alert')).toContainText('phone number or an email');
        await form.getByLabel('Phone').fill('306 555 0101');
        await expectFitsPhone(visitor);
        await form.getByRole('button', { name: 'Register' }).click();
        await expect(visitor.getByTestId('register-done')).toContainText("You're in!");
        await expect(visitor.getByTestId('register-done')).toContainText('$20');
        await visitor.getByRole('link', { name: 'Open', exact: true }).click();
        await expect(visitor.getByTestId('entry')).toContainText('Vera Visitor');

        // ... changes their mind, and the public list has no contact details
        await visitor.getByRole('button', { name: 'Withdraw' }).click();
        await expect(visitor.getByTestId('entry')).toContainText('Withdrawn');
        await visitor.goto(`/t/${token}?tab=register`);
        await form.getByText('Open singles').click();
        await form.getByLabel('Your full name').fill('Vera Visitor');
        await form.getByLabel('Phone').fill('306 555 0101');
        await form.getByRole('button', { name: 'Register' }).click();
        await expect(visitor.getByTestId('register-done')).toBeVisible();

        // ----- The organiser fills the rest; a fifth single goes on the waiting list -----
        await addEntries(page.request, id, eventId('Open singles'), [['Sam One'], ['Sid Two'], ['Sol Three']]);
        await addEntries(page.request, id, eventId('Open doubles'), ['A', 'B', 'C', 'D', 'E', 'F'].map(x => [`${x} First`, `${x} Second`]));
        await visitor.goto(`/t/${token}?tab=register`);
        await expect(form.getByText('Full, waiting list')).toBeVisible();
        await visitor.goto(`/t/${token}?tab=entries`);
        await expect(visitor.getByText('Vera Visitor')).toBeVisible();
        await expect(visitor.locator('body')).not.toContainText('555 0101');

        await page.reload();
        await expect(page.getByTestId('entry-row').filter({ hasText: 'Vera Visitor' }).filter({ hasText: '306 555 0101' }).first()).toBeVisible();

        // ----- Draws -----
        for (const [event, count] of [['Open singles', 4], ['Open doubles', 9]] as const) {
            await page.goto(`/dashboard/tournaments/${id}?tab=events`);
            const card = page.getByTestId(`event-${event}`);
            await card.getByRole('button', { name: 'Make the draw' }).click();
            await card.getByRole('button', { name: 'Draw lots' }).click();
            await card.getByRole('button', { name: 'Save draw' }).click();
            await expect(page).toHaveURL(/tab=schedule/);
            const n = (await query('matches', 'match_id, event_id', 'tournament_id')).filter((m: any) => m.event_id === eventId(event)).length;
            expect(n).toBeGreaterThanOrEqual(count === 4 ? 3 : 9);
        }

        // ----- Schedule on two courts -----
        const planner = page.getByTestId('schedule-planner');
        await planner.getByLabel('First match').fill('08:00');
        await planner.getByRole('button', { name: 'Work out the times' }).click();
        await expect(page.getByTestId('plan-preview')).toContainText('first at 08:00');
        await planner.getByRole('button', { name: 'Save schedule' }).click();
        await expect(page.getByRole('status')).toContainText('Schedule saved');
        await expect(page.getByText('No time yet')).toHaveCount(0);

        // ----- Tournament day -----
        await page.getByRole('button', { name: 'run', exact: true }).click();
        await page.getByTestId('check-in').getByLabel(/Vera Visitor/).check();
        await expect(page.getByTestId('check-in')).toContainText('1 of 10 here');
        const total = (await query('matches', 'match_id', 'tournament_id')).length;
        const court = page.getByTestId('court-1');
        for (let i = 0; i < total; i++) {
            await court.getByRole('button', { name: 'Call to court 1' }).click();
            await expect(court).toContainText('Playing');
            if (i === 0) {
                await visitor.goto(`/t/${token}`);
                await expect(visitor.getByText('On court now')).toBeVisible();
            }
            await court.getByRole('button', { name: 'Enter result' }).click();
            if (i === 1) {
                await court.getByRole('button', { name: 'Walkover' }).click();
                await court.getByText('Winner:').locator('..').getByRole('button').first().click();
            } else {
                await court.getByRole('button', { name: '6-3' }).first().click();
            }
            await court.getByRole('button', { name: 'Save result' }).click();
            await expect(court).not.toContainText('Playing');
        }
        await expect(court).toContainText('No matches left');

        // ----- Results -----
        await page.getByRole('button', { name: 'results', exact: true }).click();
        await page.getByRole('button', { name: 'Publish results' }).click();
        await expect(page.getByTestId('publish-card')).toContainText('Results are published');
        await expect(page.getByTestId('podium')).toContainText('Champion');
        await visitor.goto(`/t/${token}`);
        await expect(visitor.getByTestId('podium')).toContainText('Open singles');
        await expect(visitor.getByTestId('podium')).toContainText('Open doubles');
        await visitor.getByRole('button', { name: 'Open doubles' }).click();
        await expect(visitor.getByTestId('group-A')).toBeVisible();
        await expect(visitor.getByTestId('bracket')).toBeVisible();

        // ----- Every tab fits a phone -----
        await expectFitsPhone(visitor);
        await page.setViewportSize({ width: 375, height: 812 });
        for (const tab of ['events', 'entries', 'schedule', 'run', 'results', 'info']) {
            await page.goto(`/dashboard/tournaments/${id}?tab=${tab}`);
            await expect(page.getByRole('heading', { name })).toBeVisible();
            await expectFitsPhone(page);
        }
        await ctx.close();
        await page.context().close();
    });
});
