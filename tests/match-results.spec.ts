import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/auth';
import { MEMBER_STORAGE_STATE } from './setup/env';

type Row = Record<string, any>;

async function q(page: Page, data: Row): Promise<any> {
    const res = await page.request.post('/api/query', { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data;
}

const rows = (page: Page, table: string, select: string, column: string, value: unknown): Promise<Row[]> =>
    q(page, { table, action: 'select', select, filters: [{ column, op: 'eq', value }] });

/** Players of the seeded team that only this test uses. */
async function addPlayers(page: Page, ...names: string[]): Promise<Row[]> {
    const team_id = (await q(page, { table: 'players', action: 'select', select: 'team_id' }))[0].team_id;
    return q(page, {
        table: 'players', action: 'insert', returning: true, select: '*',
        values: names.map(n => ({ full_name: `${n} ${crypto.randomUUID().slice(0, 8)}`, team_id })),
    });
}

async function addMatch(page: Page, a: Row[], b: Row[], values: Row, sets: [number, number][] = []): Promise<{ id: number; rows: Row[]; sets: Row[] }> {
    const match = await q(page, {
        table: 'matches', action: 'insert', returning: true, select: '*', single: 'one',
        values: { team_id: a[0].team_id, match_date: '2026-12-10', surface: 'clay', format: a.length > 1 ? 'doubles' : 'singles', status: 'completed', ...values },
    });
    const side = (players: Row[], s: 'A' | 'B') => players.map((p, i) => ({
        match_id: match.match_id, player_id: p.player_id, display_name: p.full_name, side: s,
        role: s === 'A' ? 'player' : `opponent_${i + 1}`, is_tracked: s === 'A',
    }));
    const matchRows = await q(page, { table: 'match_players', action: 'insert', returning: true, select: '*', values: [...side(a, 'A'), ...side(b, 'B')] });
    const setRows = sets.length
        ? await q(page, {
            table: 'sets', action: 'insert', returning: true, select: '*',
            values: sets.map(([x, y], i) => ({ match_id: match.match_id, set_number: i + 1, games_side_a: x, games_side_b: y, started_at: '2026-12-10T18:00:00Z' })),
        })
        : [];
    return { id: match.match_id, rows: matchRows, sets: setRows };
}

test.describe('Live score', () => {
    test('continues from the saved score of the chosen set, and the sets decide the result', async ({ authenticatedPage: page }) => {
        const [a, b] = await addPlayers(page, 'Live A', 'Live B');
        const match = await addMatch(page, [a], [b], { status: 'in_progress' }, [[6, 4], [3, 2]]);

        await page.goto(`/dashboard/live/${match.id}`);
        await page.getByRole('button', { name: 'Sets', exact: true }).click();
        await page.getByRole('heading', { name: 'Set 1' }).click();
        await page.getByRole('heading', { name: 'Set 2' }).click();
        await page.getByRole('button', { name: '+', exact: true }).first().click();
        await page.getByRole('button', { name: '+', exact: true }).first().click();

        const games = async () => (await rows(page, 'sets', '*', 'match_id', match.id))
            .sort((x, y) => x.set_number - y.set_number).map(s => `${s.games_side_a}-${s.games_side_b}`).join(' ');
        await expect.poll(games).toBe('6-4 5-2');

        await page.getByRole('button', { name: /Match/ }).first().click();
        await page.locator('main select').first().selectOption('completed');
        await expect.poll(async () => (await rows(page, 'matches', '*', 'match_id', match.id))[0])
            .toMatchObject({ status: 'completed', final_result: 'win', score_line: '6-4 5-2' });
    });
});

test.describe('Match and player changes', () => {
    test('changes a player, keeps the stats rows, then deletes the match', async ({ authenticatedPage: page }) => {
        const [a, b, c] = await addPlayers(page, 'Edit A', 'Edit B', 'Edit C');
        const match = await addMatch(page, [a], [b], { final_result: 'win', completed_at: '2026-12-11T01:02:03Z' }, [[6, 1]]);

        await page.goto(`/dashboard/matches/${match.id}/edit`);
        const opponent = page.getByRole('group', { name: 'Opponents' }).locator('select');
        await expect(opponent).toHaveValue(String(b.player_id));
        await opponent.selectOption('');
        await page.getByRole('button', { name: 'Save Changes' }).click();
        await expect(page.getByRole('alert')).toContainText('Choose a player');
        await opponent.selectOption(String(c.player_id));
        await page.getByRole('button', { name: 'Save Changes' }).click();
        await page.waitForURL(new RegExp(`/matches/${match.id}$`));
        await expect(page.getByRole('heading', { name: c.full_name })).toBeVisible();

        const after = await rows(page, 'match_players', '*', 'match_id', match.id);
        expect(after.map(r => r.match_player_id).sort()).toEqual(match.rows.map(r => r.match_player_id).sort());
        expect(after.find(r => r.side === 'B')).toMatchObject({ player_id: c.player_id, display_name: c.full_name });
        const [saved] = await rows(page, 'matches', '*', 'match_id', match.id);
        expect(new Date(saved.completed_at).toISOString()).toBe('2026-12-11T01:02:03.000Z');
        // Elo follows the new opponent
        expect(await rows(page, 'rating_history', '*', 'player_id', c.player_id)).toHaveLength(1);
        expect(await rows(page, 'rating_history', '*', 'player_id', b.player_id)).toHaveLength(0);

        page.once('dialog', d => d.dismiss());
        await page.getByRole('button', { name: 'Delete Match' }).click();
        expect(await rows(page, 'matches', 'match_id', 'match_id', match.id)).toHaveLength(1);
        page.once('dialog', d => d.accept());
        await page.getByRole('button', { name: 'Delete Match' }).click();
        await page.waitForURL(/\/dashboard\/matches$/);
        expect(await rows(page, 'matches', 'match_id', 'match_id', match.id)).toHaveLength(0);
        expect(await rows(page, 'rating_history', '*', 'player_id', a.player_id)).toHaveLength(0);

        // An admin brings it back, with its sets and ratings
        await page.goto('/dashboard/team/admin');
        await expect(page.getByRole('heading', { name: /Recently deleted/ })).toBeVisible();
        const item = page.getByTestId('deleted-item').filter({ hasText: a.full_name });
        await item.getByRole('button', { name: 'Restore' }).click();
        await expect(item).toHaveCount(0);
        expect(await rows(page, 'matches', 'match_id', 'match_id', match.id)).toHaveLength(1);
        expect(await rows(page, 'sets', '*', 'match_id', match.id)).toHaveLength(1);
        expect(await rows(page, 'rating_history', '*', 'player_id', a.player_id)).toHaveLength(1);
    });

    test('a member changes the matches they entered, not those of others', async ({ authenticatedPage: page, browser, baseURL }) => {
        const [a, b] = await addPlayers(page, 'Own A', 'Own B');
        const theirs = await addMatch(page, [a], [b], { status: 'in_progress' });

        const context = await browser.newContext({ baseURL, storageState: MEMBER_STORAGE_STATE });
        const member = await context.newPage();
        const own = await addMatch(member, [a], [b], { final_result: 'win' });

        await member.goto(`/dashboard/matches/${own.id}`);
        await expect(member.getByRole('button', { name: 'Edit Match' })).toBeVisible();
        await expect(member.getByRole('button', { name: 'Delete Match' })).toHaveCount(0);

        await member.goto(`/dashboard/matches/${theirs.id}`);
        await expect(member.getByRole('heading', { name: a.full_name })).toBeVisible();
        await expect(member.getByRole('button', { name: 'Edit Match' })).toHaveCount(0);
        for (const path of [`/dashboard/matches/${theirs.id}/edit`, `/dashboard/live/${theirs.id}`]) {
            await member.goto(path);
            await expect(member.getByText('Only the person who entered this match or a team admin')).toBeVisible();
        }
        await context.close();
    });

    test('the opponent reports a mistake, the admin corrects it, the opponent confirms', async ({ authenticatedPage: page, browser, baseURL }) => {
        const [a, b] = await addPlayers(page, 'Report A', 'Report B');
        const context = await browser.newContext({ baseURL, storageState: MEMBER_STORAGE_STATE });
        const member = await context.newPage();
        expect((await member.request.post(`/api/players/${b.player_id}/claim`)).ok()).toBeTruthy();
        const match = await addMatch(page, [a], [b], { final_result: 'win', match_date: new Date().toISOString().slice(0, 10) }, [[6, 1]]);

        await member.goto('/dashboard');
        await member.getByRole('link', { name: new RegExp(`${a.full_name} vs ${b.full_name}`) }).filter({ hasText: 'Confirm' }).click();
        const panel = member.getByRole('region', { name: 'Result confirmation' });
        await expect(panel).toContainText('Is this result right?');
        await panel.getByRole('button', { name: 'Report a mistake' }).click();
        await panel.getByLabel('What is wrong?').fill('It was 6-2');
        await panel.getByRole('button', { name: 'Send report' }).click();
        await expect(panel).toContainText('A player says this result is wrong');

        await page.goto('/dashboard');
        await page.getByRole('link', { name: new RegExp(`${a.full_name} vs ${b.full_name}`) }).filter({ hasText: 'Reported' }).click();
        const adminPanel = page.getByRole('region', { name: 'Result confirmation' });
        await expect(adminPanel).toContainText('Reported by E2E Member: “It was 6-2”');
        await expect(adminPanel.getByRole('button', { name: 'Keep this result' })).toBeVisible();
        await q(page, { table: 'sets', action: 'update', values: { games_side_b: 2 }, filters: [{ column: 'match_id', op: 'eq', value: match.id }] });

        await member.reload();
        await expect(panel).toContainText('Is this result right?');
        await panel.getByRole('button', { name: 'Confirm result' }).click();
        await expect(panel).toContainText('Confirmed by E2E Member');
        await member.request.post(`/api/players/${b.player_id}/link`, { data: { user_id: null } });
        await context.close();
    });

    test('deleting a player keeps their matches under the name', async ({ authenticatedPage: page }) => {
        const [a, b] = await addPlayers(page, 'Keep A', 'Gone B');
        const match = await addMatch(page, [a], [b], { final_result: 'win' });

        await page.goto(`/dashboard/players/${b.player_id}`);
        page.once('dialog', d => d.accept());
        await page.getByRole('button', { name: 'Delete Player' }).click();
        await page.waitForURL(/\/dashboard\/players$/);

        expect(await rows(page, 'players', 'player_id', 'player_id', b.player_id)).toHaveLength(0);
        const row = (await rows(page, 'match_players', '*', 'match_id', match.id)).find(r => r.side === 'B');
        expect(row).toMatchObject({ player_id: null, display_name: b.full_name });
        expect(await rows(page, 'rating_history', '*', 'player_id', a.player_id)).toHaveLength(1);
    });
});

test.describe('Player numbers', () => {
    test.use({ timezoneId: 'America/Regina' });

    test('compare counts each player from their own side', async ({ authenticatedPage: page }) => {
        const [a, b] = await addPlayers(page, 'Stat A', 'Stat B');
        // B wins twice from side B and once from side A; A wins once
        const first = await addMatch(page, [a], [b], { final_result: 'loss', match_date: '2026-12-05' }, [[2, 6]]);
        await addMatch(page, [a], [b], { final_result: 'loss' });
        await addMatch(page, [b], [a], { final_result: 'win' });
        await addMatch(page, [a], [b], { final_result: 'win' });
        // None of these is a result between the two
        await addMatch(page, [a], [b], { status: 'scheduled' });
        await addMatch(page, [a, b], [{ player_id: null, full_name: 'Guest 1' }, { player_id: null, full_name: 'Guest 2' }], { final_result: 'win' });
        await q(page, {
            table: 'set_player_tech_stats', action: 'insert',
            values: { set_id: first.sets[0].set_id, match_player_id: first.rows.find(r => r.side === 'B')!.match_player_id, aces: 4, first_serve_in: 6, first_serve_total: 10 },
        });

        await page.goto(`/dashboard/compare?player1=${a.player_id}&player2=${b.player_id}`);
        await expect(page.getByText('Match History (4 matches)')).toBeVisible();
        await expect(page.getByText('Dec 5, 2026')).toBeVisible();
        const row = (label: string) => page.getByText(label, { exact: true }).first().locator('xpath=..');
        await expect(row('Total Matches')).toHaveText('5Total Matches5');
        await expect(row('Wins')).toHaveText('2Wins4');
        await expect(row('Losses')).toHaveText('3Losses1');
        await expect(row('Aces / Match')).toHaveText('–Aces / Match4.0');
        await expect(row('1st Serve %')).toHaveText('–1st Serve %60.0%');
    });

    test('new match starts on the local day in the evening', async ({ authenticatedPage: page }) => {
        await page.clock.setFixedTime(new Date('2026-12-22T02:30:00Z')); // 20:30 on Dec 21 in Regina
        await page.goto('/dashboard/matches/new');
        await expect(page.locator('input[name=match_date]')).toHaveValue('2026-12-21');
    });
});
