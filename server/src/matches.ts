/**
 * Saves a whole match in one transaction: either everything is stored or
 * nothing is, also when the connection drops halfway.
 *
 *   POST /api/matches      { match, players, sets: [{ set, techStats, tacticalStats, pmStats }] }
 *                          match.client_id (a UUID, optional) names this request: sending it
 *                          again returns the match that was saved the first time
 *   PUT  /api/matches/:id  { match, players }  players with match_player_id are changed in place
 *
 * Every row goes through the same column checks and access rules as /api/query.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError, executeQuery, runWrites, type QueryRequest, type WriteInfo } from './query.js';
import { requireUser } from './auth.js';
import { logWrite } from './activity.js';
import { queueFromWrite } from './notifyEvents.js';
import { recomputeRatingsSafe } from './ratings.js';

type Row = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
function rowList(v: unknown, name: string, max: number): Row[] {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > max || !v.every(isRow)) throw new ApiError(400, `Invalid ${name}`);
    return v;
}
function body(request: FastifyRequest): Row & { match: Row } {
    const b = request.body;
    if (!isRow(b) || !isRow(b.match)) throw new ApiError(400, 'A match is required');
    return b as Row & { match: Row };
}

async function saved(request: FastifyRequest, userId: string, action: 'insert' | 'update', match: Row, values: Row) {
    const req: QueryRequest = { table: 'matches', action, values };
    logWrite(request, userId, req, [match.match_id]);
    void queueFromWrite(req, [match.match_id]);
    if (typeof match.team_id === 'string') await recomputeRatingsSafe(match.team_id);
}

export async function registerMatchRoutes(app: FastifyInstance) {
    app.post('/api/matches', async request => {
        const userId = await requireUser(request);
        const b = body(request);
        const players = rowList(b.players, 'players', 4);
        const sets = rowList(b.sets, 'sets', 20);
        const { match_id: _generated, ...values } = b.match;

        const clientId = values.client_id ?? null;
        if (clientId !== null && !(typeof clientId === 'string' && UUID.test(clientId))) throw new ApiError(400, 'Invalid client_id');
        const savedBefore = async () => {
            if (clientId === null) return undefined;
            const rows = (await executeQuery(userId, {
                table: 'matches', action: 'select', select: '*',
                filters: [{ column: 'created_by', op: 'eq', value: userId }, { column: 'client_id', op: 'eq', value: clientId }],
            })) as Row[];
            return rows.at(0);
        };
        const before = await savedBefore();
        if (before) return { data: before };
        let repeated = false;

        const match = await runWrites(userId, async run => {
            const row = (await run({ table: 'matches', action: 'insert', values, returning: true, select: '*', single: 'one' })) as Row;
            const match_id = row.match_id;
            if (players.length) await run({ table: 'match_players', action: 'insert', values: players.map(p => ({ ...p, match_id })) });
            for (const s of sets) {
                if (!isRow(s.set)) throw new ApiError(400, 'Invalid set');
                const set = (await run({
                    table: 'sets', action: 'insert', values: { ...s.set, match_id }, returning: true, select: 'set_id', single: 'one',
                })) as Row;
                for (const [table, stats] of [
                    ['set_player_tech_stats', s.techStats],
                    ['set_player_tactical_stats', s.tacticalStats],
                    ['set_player_physical_mental_stats', s.pmStats],
                ] as const) {
                    const list = rowList(stats, 'stats', 4);
                    if (list.length) await run({ table, action: 'insert', values: list.map(r => ({ ...r, set_id: set.set_id })) });
                }
            }
            return row;
        }).catch(async err => {
            // The same request, sent twice at once: the other one saved it
            const other = await savedBefore();
            if (!other) throw err;
            repeated = true;
            return other;
        });
        if (!repeated) await saved(request, userId, 'insert', match, values);
        return { data: match };
    });

    app.put('/api/matches/:id', async request => {
        const userId = await requireUser(request);
        const id = Number((request.params as { id: string }).id);
        if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError(400, 'Invalid match id');
        const b = body(request);
        const players = rowList(b.players, 'players', 4);
        const { match_id: _id, team_id: _team, ...values } = b.match;

        const match = await runWrites(userId, async run => {
            const info: WriteInfo = { ids: [] };
            const ofMatch = { column: 'match_id', op: 'eq', value: id } as const;
            const rows = (await run({ table: 'matches', action: 'update', values, filters: [ofMatch], returning: true, select: '*' })) as Row[];
            if (!rows.length) throw new ApiError(403, 'Only the person who entered this match or a team admin can change it', '42501');
            for (const { match_player_id, ...player } of players) {
                if (match_player_id) {
                    await run({
                        table: 'match_players', action: 'update', values: { ...player, match_id: id },
                        filters: [ofMatch, { column: 'match_player_id', op: 'eq', value: match_player_id }],
                    }, info);
                    if (!info.ids.length) throw new ApiError(409, 'This match was changed by someone else. Reload and try again.', 'conflict');
                } else await run({ table: 'match_players', action: 'insert', values: { ...player, match_id: id } });
            }
            return rows[0];
        });
        await saved(request, userId, 'update', match, values);
        return { data: match };
    });
}
