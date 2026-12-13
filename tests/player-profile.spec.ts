import { test, expect, type APIRequestContext } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

async function q(api: APIRequestContext, body: Record<string, unknown>): Promise<any> {
    const res = await api.post('/api/query', { data: body });
    const json = await res.json();
    if (!res.ok()) throw new Error(`query -> ${res.status()}: ${JSON.stringify(json)}`);
    return json.data;
}

test.describe('Player profile', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates data; local test database only');

    test('record, head-to-head, "This is me" and the public profile', async ({ page, browser }) => {
        const api = page.request;
        const me = (await (await api.get('/api/auth/me')).json()).user;
        const teamId = (await q(api, { table: 'team_members', action: 'select', select: 'team_id', filters: [{ column: 'user_id', op: 'eq', value: me.id }] }))[0].team_id;
        const stamp = Date.now() % 100000;
        const [hero, rival] = await q(api, {
            table: 'players', action: 'insert', returning: true,
            values: [{ full_name: `Hero ${stamp}`, team_id: teamId, level: '4.0' }, { full_name: `Rival ${stamp}`, team_id: teamId }],
        });
        // Hero beats Rival twice, then loses once (scores entered from either side)
        const games: [string, 'A' | 'B', [number, number][]][] = [
            ['2026-10-01', 'A', [[6, 3], [6, 4]]],
            ['2026-10-08', 'B', [[2, 6], [3, 6]]],
            ['2026-10-15', 'A', [[4, 6], [6, 7]]],
        ];
        for (const [date, heroSide, sets] of games) {
            const m = await q(api, { table: 'matches', action: 'insert', returning: true, single: 'one', values: { team_id: teamId, match_date: date, surface: 'hard', format: 'singles', status: 'completed' } });
            await q(api, { table: 'match_players', action: 'insert', values: [
                { match_id: m.match_id, player_id: hero.player_id, display_name: hero.full_name, side: heroSide, role: 'player' },
                { match_id: m.match_id, player_id: rival.player_id, display_name: rival.full_name, side: heroSide === 'A' ? 'B' : 'A', role: 'player' },
            ] });
            await q(api, { table: 'sets', action: 'insert', values: sets.map(([a, b], i) => ({ match_id: m.match_id, set_number: i + 1, games_side_a: a, games_side_b: b })) });
        }

        try {
            // Nobody is linked yet: My Profile asks who you are
            await page.goto('/dashboard/me');
            await expect(page.getByRole('heading', { name: 'My profile' })).toBeVisible();
            await page.getByLabel('Search players').fill(`Hero ${stamp}`);
            await page.getByRole('button', { name: 'This is me' }).click();

            // Now it is your profile
            await expect(page.getByRole('heading', { name: `Hero ${stamp}` })).toBeVisible();
            await expect(page.getByText('You', { exact: true })).toBeVisible();
            await expect(page.getByLabel('Recent form, newest first: L W W')).toBeVisible();
            await expect(page.getByText('3 matches · 67% won')).toBeVisible();
            // Score shown from Hero's side even when Hero was side B
            await expect(page.getByText('6-2 6-3')).toBeVisible();

            // Head-to-head opens the matches against that opponent
            const h2h = page.locator('section', { hasText: 'Head-to-head' });
            await h2h.getByRole('button', { name: new RegExp(`Rival ${stamp}`) }).click();
            await expect(h2h.getByText('4-6 6-7')).toBeVisible();

            // Share publicly and open the link signed out
            await page.getByRole('button', { name: 'Share public profile' }).click();
            await expect(page.getByRole('button', { name: 'Copy public link' })).toBeVisible();
            const profile = (await (await api.get(`/api/players/${hero.player_id}/profile`)).json()).data;
            expect(profile.publicToken).toMatch(/^[0-9a-f-]{36}$/);

            const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
            const pub = await anon.newPage();
            await pub.goto(`/p/${profile.publicToken}`);
            await expect(pub.getByRole('heading', { name: `Hero ${stamp}` })).toBeVisible();
            await expect(pub.getByText('3 matches · 67% won')).toBeVisible();
            await expect(pub.getByRole('link', { name: `Rival ${stamp}` })).toHaveCount(0);

            await page.getByRole('button', { name: 'Stop sharing' }).click();
            await expect(page.getByRole('button', { name: 'Share public profile' })).toBeVisible();
            await pub.reload();
            await expect(pub.getByText('This link does not work')).toBeVisible();
            await anon.close();
        } finally {
            await api.post(`/api/players/${hero.player_id}/link`, { data: { user_id: null } });
        }
    });
});
