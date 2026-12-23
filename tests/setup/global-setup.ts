/**
 * Runs once before the tests.
 *  - Local mode (default): seeds the throwaway database with a test team, an admin
 *    account, a second approved member, a pending join request, players and matches.
 *  - External mode (E2E_BASE_URL set): only signs in with E2E_USER_EMAIL / E2E_USER_PASSWORD.
 * Either way it saves the signed-in browser state to tests/.auth/user.json.
 */
import { request, type APIRequestContext } from '@playwright/test';
import { BASE_URL, EXTERNAL_BASE_URL, MEMBER_STORAGE_STATE, STORAGE_STATE, TEST_USER } from './env';

type Row = Record<string, unknown>;

async function call(api: APIRequestContext, path: string, body?: unknown, method = 'POST') {
    const res = await api.fetch(path, { method, data: body });
    const json = await res.json().catch(() => null);
    if (!res.ok()) throw new Error(`${method} ${path} -> ${res.status()}: ${JSON.stringify(json)}`);
    return json;
}

async function q(api: APIRequestContext, body: Row): Promise<any> {
    return (await call(api, '/api/query', body)).data;
}

async function signIn(api: APIRequestContext, email: string, password: string, fullName: string) {
    const login = await api.post('/api/auth/login', { data: { email, password } });
    if (login.ok()) return (await login.json()).user;
    if (EXTERNAL_BASE_URL) {
        throw new Error(`Could not sign in to ${EXTERNAL_BASE_URL} as ${email}. Check E2E_USER_EMAIL / E2E_USER_PASSWORD.`);
    }
    return (await call(api, '/api/auth/signup', { email, password, full_name: fullName })).user;
}

async function seed(admin: APIRequestContext, adminId: string) {
    const existing = await q(admin, {
        table: 'team_members', action: 'select', select: 'team_id',
        filters: [{ column: 'user_id', op: 'eq', value: adminId }],
    });
    if (existing.length) return; // already seeded (API server was reused)

    const team = await q(admin, {
        table: 'teams', action: 'insert', values: { name: 'E2E Team', created_by: adminId },
        returning: true, select: '*', single: 'one',
    });
    await q(admin, {
        table: 'team_members', action: 'insert',
        values: { team_id: team.id, user_id: adminId, role: 'admin', status: 'approved' },
    });

    // A second member (approved) and a pending join request
    for (const [email, name, approve] of [
        ['e2e-member@tennistrack.test', 'E2E Member', true],
        ['e2e-pending@tennistrack.test', 'E2E Pending', false],
    ] as const) {
        const other = await request.newContext({ baseURL: BASE_URL });
        const user = await signIn(other, email, TEST_USER.password, name);
        const req = await q(other, {
            table: 'team_members', action: 'insert',
            values: { team_id: team.id, user_id: user.id, role: 'member', status: 'pending' },
            returning: true, single: 'one',
        });
        if (approve) await other.storageState({ path: MEMBER_STORAGE_STATE });
        await other.dispose();
        if (approve) {
            await call(admin, `/api/teams/${team.id}/members/${req.id}`, { status: 'approved' }, 'PATCH');
        }
    }

    const players = await q(admin, {
        table: 'players', action: 'insert', returning: true,
        values: [
            { full_name: 'Alex Nguyen', team_id: team.id, gender: 'male' },
            { full_name: 'Binh Tran', team_id: team.id, gender: 'female' },
        ],
    });
    const [p1, p2] = players.map((p: Row) => p.player_id);
    const today = new Date().toISOString().slice(0, 10);

    for (const status of ['completed', 'in_progress'] as const) {
        const match = await q(admin, {
            table: 'matches', action: 'insert', returning: true, single: 'one',
            values: {
                team_id: team.id, match_date: today, surface: 'hard', format: 'singles', status,
                final_result: status === 'completed' ? 'win' : null,
            },
        });
        await q(admin, {
            table: 'match_players', action: 'insert',
            values: [
                { match_id: match.match_id, player_id: p1, display_name: 'Alex Nguyen', side: 'A', role: 'player', is_tracked: true },
                { match_id: match.match_id, player_id: p2, display_name: 'Binh Tran', side: 'B', role: 'opponent_1', is_tracked: false },
            ],
        });
        await q(admin, {
            table: 'sets', action: 'insert',
            values: { match_id: match.match_id, set_number: 1, games_side_a: status === 'completed' ? 6 : 2, games_side_b: status === 'completed' ? 3 : 1 },
        });
    }
}

export default async function globalSetup() {
    const admin = await request.newContext({ baseURL: BASE_URL });
    const user = await signIn(admin, TEST_USER.email, TEST_USER.password, TEST_USER.fullName);
    if (!EXTERNAL_BASE_URL) await seed(admin, user.id);
    await admin.storageState({ path: STORAGE_STATE });
    await admin.dispose();
}
