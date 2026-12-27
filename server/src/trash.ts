/**
 * Deleted matches and players are kept for 90 days, so an admin can bring them
 * back. query.ts saves them here in the same transaction as the delete.
 *
 *   GET  /api/teams/:teamId/deleted              what can be restored (admins)
 *   POST /api/teams/:teamId/deleted/:id/restore  put it back (admins)
 */
import { isSystemAdmin } from './systemAdmin.js';
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { recomputeRatings } from './ratings.js';

const KEEP_DAYS = 90;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATS_TABLES = ['set_player_tech_stats', 'set_player_tactical_stats', 'set_player_physical_mental_stats'] as const;

const rowsOf = (table: string, where: string) => `(select coalesce(jsonb_agg(to_jsonb(x)), '[]') from ${table} x where ${where})`;

/** Saves the rows that are about to be deleted. */
export async function saveDeleted(client: PoolClient, table: string, ids: unknown[], userId: string): Promise<void> {
    if (!ids.length || (table !== 'matches' && table !== 'players')) return;
    await client.query('delete from deleted_items where deleted_at < now() - make_interval(days => $1)', [KEEP_DAYS]);
    if (table === 'players') {
        await client.query(
            `insert into deleted_items (team_id, kind, label, data, deleted_by)
             select p.team_id, 'player', p.full_name, jsonb_build_object(
                 'player', to_jsonb(p),
                 'match_player_ids', (select coalesce(jsonb_agg(match_player_id), '[]') from match_players where player_id = p.player_id),
                 'pair1_ids', (select coalesce(jsonb_agg(id), '[]') from tournament_pairs where player1_id = p.player_id),
                 'pair2_ids', (select coalesce(jsonb_agg(id), '[]') from tournament_pairs where player2_id = p.player_id),
                 'fund_charge_ids', (select coalesce(jsonb_agg(id), '[]') from fund_charges where player_id = p.player_id)), $2
             from players p where p.player_id::text = any($1::text[]) and p.team_id is not null`,
            [ids.map(String), userId]
        );
        return;
    }
    // Tournament matches are left out: the draw makes and replaces them.
    const side = (s: string) => `(select string_agg(display_name, ' & ' order by match_player_id) from match_players where match_id = m.match_id and side = '${s}')`;
    await client.query(
        `insert into deleted_items (team_id, kind, label, data, deleted_by)
         select m.team_id, 'match', concat_ws(' · ', concat_ws(' vs ', ${side('A')}, ${side('B')}), nullif(m.score_line, ''), to_char(m.match_date, 'YYYY-MM-DD')),
                jsonb_build_object(
                    'match', to_jsonb(m),
                    'match_players', ${rowsOf('match_players', 'x.match_id = m.match_id')},
                    'sets', ${rowsOf('sets', 'x.match_id = m.match_id')},
                    ${STATS_TABLES.map(t => `'${t}', ${rowsOf(t, 'x.set_id in (select set_id from sets where match_id = m.match_id)')}`).join(', ')}), $2
         from matches m where m.match_id::text = any($1::text[]) and m.tournament_id is null and m.team_id is not null`,
        [ids.map(String), userId]
    );
}

const insertRows = (client: PoolClient, table: string, rows: unknown) =>
    client.query(`insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows)]);

type Row = Record<string, any>;

async function restoreMatch(client: PoolClient, data: Row): Promise<void> {
    // Whoever is gone since then can't be linked again; their name is in display_name.
    const { rows: users } = await client.query('select 1 from app_users where id = $1', [data.match.created_by]);
    if (!users.length) data.match.created_by = null;
    const { rows: players } = await client.query('select player_id::text as id from players where player_id::text = any($1::text[])', [
        data.match_players.map((mp: Row) => String(mp.player_id)),
    ]);
    const existing = new Set(players.map(p => p.id));
    for (const mp of data.match_players) if (!existing.has(String(mp.player_id))) mp.player_id = null;

    await insertRows(client, 'matches', [data.match]);
    for (const table of ['match_players', 'sets', ...STATS_TABLES]) await insertRows(client, table, data[table]);
}

async function restorePlayer(client: PoolClient, data: Row): Promise<void> {
    const { player } = data;
    // The account may be gone, or linked to another player by now
    const { rows } = await client.query(
        `select 1 from app_users u where u.id = $1
         and not exists (select 1 from players p where p.team_id = $2 and p.user_id = u.id)`,
        [player.user_id, player.team_id]
    );
    if (!rows.length) player.user_id = null;
    await insertRows(client, 'players', [player]);
    const id = player.player_id;
    await client.query('update match_players set player_id = $1 where player_id is null and match_player_id::text = any($2::text[])', [id, data.match_player_ids.map(String)]);
    await client.query('update tournament_pairs set player1_id = $1 where player1_id is null and id::text = any($2::text[])', [id, data.pair1_ids.map(String)]);
    await client.query('update tournament_pairs set player2_id = $1 where player2_id is null and id::text = any($2::text[])', [id, data.pair2_ids.map(String)]);
    // Missing in what was deleted before the club fund existed
    await client.query('update fund_charges set player_id = $1 where player_id is null and id::text = any($2::text[])', [id, (data.fund_charge_ids ?? []).map(String)]);
}

async function requireTeamAdmin(teamId: string, userId: string): Promise<void> {
    if (!UUID.test(teamId)) throw new ApiError(400, 'Invalid team id');
    const { rows } = await pool.query('select app_is_admin($1::uuid, $2::uuid) as ok', [teamId, userId]);
    if (!rows[0]?.ok && !(await isSystemAdmin(userId))) throw new ApiError(403, 'Admins only', '42501');
}

export async function registerTrashRoutes(app: FastifyInstance) {
    app.get('/api/teams/:teamId/deleted', async request => {
        const userId = await requireUser(request);
        const { teamId } = request.params as { teamId: string };
        await requireTeamAdmin(teamId, userId);
        const { rows } = await pool.query(
            `select d.id::float8 as id, d.kind, d.label, d.deleted_at, coalesce(nullif(u.full_name, ''), u.email::text) as deleted_by_name
             from deleted_items d left join app_users u on u.id = d.deleted_by
             where d.team_id = $1 and d.deleted_at > now() - make_interval(days => $2)
             order by d.deleted_at desc, d.id desc limit 200`,
            [teamId, KEEP_DAYS]
        );
        return { data: rows };
    });

    app.post('/api/teams/:teamId/deleted/:id/restore', async request => {
        const userId = await requireUser(request);
        const { teamId, id } = request.params as { teamId: string; id: string };
        await requireTeamAdmin(teamId, userId);
        if (!/^\d{1,15}$/.test(id)) throw new ApiError(400, 'Invalid id');
        const client = await pool.connect();
        let kind: string;
        let entityId: number;
        try {
            await client.query('begin');
            const { rows } = await client.query('delete from deleted_items where id = $1 and team_id = $2 returning kind, data', [id, teamId]);
            if (!rows[0]) throw new ApiError(404, 'It was already restored, or its 90 days are over', 'not_found');
            kind = rows[0].kind;
            const data = rows[0].data as Row;
            if (kind === 'match') await restoreMatch(client, data);
            else await restorePlayer(client, data);
            entityId = kind === 'match' ? data.match.match_id : data.player.player_id;
            await client.query('commit');
        } catch (err) {
            await client.query('rollback');
            throw err;
        } finally {
            client.release();
        }
        await recomputeRatings(teamId);
        void logActivity(request, { userId, action: 'restore', entity: kind === 'match' ? 'matches' : 'players', entityId: String(entityId), teamId });
        return { data: { kind, id: entityId } };
    });
}
