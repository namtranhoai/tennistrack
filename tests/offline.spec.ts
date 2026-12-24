import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/auth';
import { BUILT_BASE_URL, EXTERNAL_BASE_URL } from './setup/env';

type Row = Record<string, any>;

// page.request does not go through the page, so it still works while the page is offline
async function q(page: Page, data: Row): Promise<any> {
    const res = await page.request.post('/api/query', { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data;
}
const select = (page: Page, table: string, columns: string, column: string, value: unknown): Promise<Row[]> =>
    q(page, { table, action: 'select', select: columns, filters: [{ column, op: 'eq', value }] });

/** A live match of its own, with set 1 at 2-1. */
async function addLiveMatch(page: Page) {
    const team_id = (await q(page, { table: 'players', action: 'select', select: 'team_id' }))[0].team_id;
    const names = ['Offline A', 'Offline B'].map(n => `${n} ${crypto.randomUUID().slice(0, 8)}`);
    const players: Row[] = await q(page, {
        table: 'players', action: 'insert', returning: true, select: '*', values: names.map(full_name => ({ full_name, team_id })),
    });
    const res = await page.request.post('/api/matches', {
        data: {
            match: { team_id, match_date: '2026-12-10', surface: 'clay', format: 'singles', status: 'in_progress' },
            players: players.map((p, i) => ({
                player_id: p.player_id, display_name: p.full_name, side: 'AB'[i], role: i ? 'opponent_1' : 'player', is_tracked: true,
            })),
            sets: [{ set: { set_number: 1, games_side_a: 2, games_side_b: 1, started_at: '2026-12-10T18:00:00Z' } }],
        },
    });
    return { id: (await res.json()).data.match_id as number, names };
}

const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const plus = (page: Page, side: 'A' | 'B') => page.getByRole('button', { name: '+', exact: true }).nth(side === 'A' ? 0 : 1);
const aces = (page: Page) => page.getByRole('button', { name: 'Increase Ace', exact: true });
const aceCount = (page: Page) => aces(page).locator('xpath=..').locator('span');

test.describe('Without a connection', () => {
    test('live score, a new set and stats stay on the device and are sent later', async ({ authenticatedPage: page, context }) => {
        const match = await addLiveMatch(page);
        await page.goto(`/dashboard/live/${match.id}`);
        await tab(page, 'Sets');
        await page.getByRole('heading', { name: 'Set 1' }).click();
        await expect(plus(page, 'A')).toBeVisible();

        await context.setOffline(true);
        await expect(page.getByText('No connection.')).toBeVisible();
        for (let i = 0; i < 4; i++) await plus(page, 'A').click();
        await page.getByRole('button', { name: 'Complete Set' }).click();
        await page.getByRole('button', { name: 'Create New Set' }).click();
        await expect(page.getByRole('heading', { name: 'Set 2' })).toBeVisible();
        await plus(page, 'B').click();

        await tab(page, 'Stats');
        await page.getByRole('button', { name: new RegExp(match.names[0]) }).click();
        await aces(page).click();
        await aces(page).click();
        await expect(page.getByText('Saved on this device. Sent when the connection is back.')).toBeVisible();
        // Another player and back: still there
        await page.getByRole('button', { name: new RegExp(match.names[1]) }).click();
        await expect(aceCount(page)).toHaveText('0');
        await page.getByRole('button', { name: new RegExp(match.names[0]) }).click();
        await expect(aceCount(page)).toHaveText('2');
        expect(await select(page, 'sets', 'set_id', 'match_id', match.id)).toHaveLength(1);

        await context.setOffline(false);
        await expect(page.getByText('All stats saved')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByText('No connection.')).toBeHidden();
        // Go on in the set that was created offline
        await aces(page).click();
        await expect(aceCount(page)).toHaveText('3');

        const saved = async () => (await select(page, 'sets', '*, set_player_tech_stats(*)', 'match_id', match.id))
            .sort((a, b) => a.set_number - b.set_number)
            .map(s => ({ score: `${s.games_side_a}-${s.games_side_b}`, done: !!s.completed_at, aces: s.set_player_tech_stats.map((r: Row) => r.aces) }));
        await expect.poll(saved, { timeout: 15_000 }).toEqual([
            { score: '6-1', done: true, aces: [] },
            { score: '0-1', done: false, aces: [3] },
        ]);
    });

    test('taps survive closing the page before they were sent', async ({ authenticatedPage: page, context }) => {
        const match = await addLiveMatch(page);
        await page.route('**/api/query', route => (route.request().postData()?.includes('"upsert"') ? route.abort() : route.continue()));
        await page.goto(`/dashboard/live/${match.id}`);
        await tab(page, 'Sets');
        await page.getByRole('heading', { name: 'Set 1' }).click();
        await tab(page, 'Stats');
        await page.getByRole('button', { name: new RegExp(match.names[0]) }).click();
        await aces(page).click();
        await expect(aceCount(page)).toHaveText('1');
        await page.close();

        const again = await context.newPage();
        await again.goto('/dashboard');
        const [set] = await select(again, 'sets', 'set_id', 'match_id', match.id);
        await expect.poll(async () => (await select(again, 'set_player_tech_stats', 'aces', 'set_id', set.set_id))[0]?.aces).toBe(1);
    });

    test('a quick result is kept, and saved once even when an answer gets lost', async ({ authenticatedPage: page }) => {
        const { names } = await addLiveMatch(page);
        await page.goto('/dashboard/matches/quick');
        const selects = page.locator('main select');
        await selects.first().selectOption({ label: names[0] });
        await selects.nth(1).selectOption({ label: names[1] });
        await page.getByRole('button', { name: '6-3', exact: true }).click();
        await page.getByRole('button', { name: '6-3', exact: true }).click();

        // The server saves the match, but its answer never arrives
        let lost = 0;
        await page.route('**/api/matches', async route => {
            if (lost++) return route.continue();
            await route.fetch();
            await route.abort();
        });
        await page.getByRole('button', { name: 'Save result' }).click();
        await page.waitForURL(/\/dashboard\/matches$/);
        await expect.poll(() => lost, { timeout: 20_000 }).toBeGreaterThan(1);
        await expect(page.getByText('Sending saved results…')).toBeHidden({ timeout: 20_000 });
        const [player] = await select(page, 'players', 'player_id', 'full_name', names[0]);
        const played = await select(page, 'matches', 'status, score_line, match_players!inner(player_id)', 'match_players.player_id', player.player_id);
        expect(played.filter(m => m.status === 'completed').map(m => m.score_line)).toEqual(['6-3 6-3']);
    });

    test('a change the server refuses is shown and can be deleted', async ({ authenticatedPage: page }) => {
        const match = await addLiveMatch(page);
        await page.goto(`/dashboard/live/${match.id}`);
        await tab(page, 'Sets');
        await page.getByRole('heading', { name: 'Set 1' }).click();
        await expect(plus(page, 'A')).toBeVisible();
        await q(page, { table: 'sets', action: 'delete', filters: [{ column: 'match_id', op: 'eq', value: match.id }] });
        await plus(page, 'A').click();
        await expect(page.getByRole('alert')).toContainText('Set 1');
        page.on('dialog', d => d.accept());
        await page.getByRole('button', { name: 'Delete them' }).click();
        await expect(page.getByRole('alert')).toBeHidden();
    });
});

// The service worker only exists in the built app
test.describe('Opening the app without a connection', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'uses the build that Playwright starts');
    test.use({ baseURL: BUILT_BASE_URL });

    test('shows the last data, and a live match can go on', async ({ authenticatedPage: page, context }) => {
        const match = await addLiveMatch(page);
        await page.goto(`/dashboard/live/${match.id}`);
        await expect(page.getByRole('heading', { name: new RegExp(match.names[0]) })).toBeVisible();
        await page.evaluate(async () => { await navigator.serviceWorker.ready; });
        await expect.poll(() => page.evaluate(async id => {
            const saved = await (await caches.open('tt-data-v1')).match('/offline-data');
            return JSON.stringify((await saved?.json())?.queries.map((x: any) => x.queryKey) ?? []).includes(`"liveMatch",${id}`);
        }, match.id)).toBe(true);

        await context.setOffline(true);
        await page.reload();
        await expect(page.getByText('No connection.')).toBeVisible();
        await tab(page, 'Sets');
        await page.getByRole('heading', { name: 'Set 1' }).click();
        await plus(page, 'B').click();
        await page.reload();
        await tab(page, 'Sets');
        await expect(page.getByText('2 - 2').or(page.getByText('2-2')).first()).toBeVisible();

        await context.setOffline(false);
        await expect.poll(async () => (await select(page, 'sets', 'games_side_b', 'match_id', match.id))[0].games_side_b, { timeout: 20_000 }).toBe(2);
    });

    test('signing out removes the saved data', async ({ page, context }) => {
        // A made-up copy, so that the shared test session stays signed in
        await context.clearCookies();
        await page.goto('/login');
        await page.evaluate(async () => {
            localStorage.setItem('tt_session', JSON.stringify({ user: { id: 'x', email: 'x@x.test', user_metadata: {} }, profile: null, teamMembership: null }));
            await (await caches.open('tt-data-v1')).put('/offline-data', new Response('{}'));
        });
        await page.goto('/dashboard');
        await page.waitForURL(/\/login/);
        await expect.poll(() => page.evaluate(async () => [localStorage.getItem('tt_session'), await caches.has('tt-data-v1')])).toEqual([null, false]);
    });
});
