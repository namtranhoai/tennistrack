/**
 * The other side confirms a saved result, or reports a mistake in it.
 *
 *   GET  /api/matches/:id/confirmation   { data: Confirmation }
 *   POST /api/matches/:id/confirmation   { status: 'confirmed' | 'disputed', note?, key }
 *   GET  /api/confirmations              { data: waiting for me, or disputed and mine to sort out }
 *
 * Who is asked: players with a linked account, except whoever entered the match
 * and their partner. An answer belongs to one result (result_key): once the
 * score, winner or players are changed it no longer counts and people are asked
 * again. Ratings do not wait for an answer. Tournament matches are left out,
 * because the organisers enter those.
 */
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { notifyDispute, notifySettled } from './notifyEvents.js';
import { addDays, linkedUsers, loadMatches, localParts, type MatchView } from './notifyData.js';

/** People are asked about matches played in the last this many days. */
const ASK_DAYS = 30;

interface Review {
    user_id: string;
    name: string;
    status: 'confirmed' | 'disputed';
    note: string | null;
    result_key: string;
    created_at: string;
}

export interface MatchConfirmation {
    match: MatchView;
    key: string;
    /** none: nobody can be asked, or the match is too old */
    state: 'none' | 'pending' | 'confirmed' | 'disputed';
    /** Accounts that may answer */
    asked: Set<string>;
    /** Answers about the current result */
    answers: Review[];
    /** Accounts that answered about an earlier version of the result */
    outdated: Set<string>;
}

export function resultKey(m: MatchView): string {
    const players = m.players.map(p => [p.side, p.player_id, p.player_id == null ? p.name : null]);
    return createHash('sha256').update(JSON.stringify([m.winner, m.sets, m.score_line, players])).digest('hex').slice(0, 16);
}

export async function loadConfirmations(matchIds: number[]): Promise<Map<number, MatchConfirmation>> {
    const out = new Map<number, MatchConfirmation>();
    if (!matchIds.length) return out;
    const matches = await loadMatches(matchIds);
    const users = await linkedUsers(matches.flatMap(m => m.players.map(p => p.player_id)).filter((x): x is number => x != null));
    const { rows } = await pool.query(
        `select c.match_id, c.user_id, c.status, c.note, c.result_key, c.created_at, coalesce(nullif(u.full_name, ''), 'A player') as name
         from match_confirmations c join app_users u on u.id = c.user_id
         where c.match_id = any($1::bigint[]) order by c.created_at`,
        [matchIds]
    );
    const oldest = addDays(localParts().date, -ASK_DAYS);
    for (const match of matches) {
        const key = resultKey(match);
        const reviews: Review[] = rows.filter(r => Number(r.match_id) === match.match_id);
        const answers = reviews.filter(r => r.result_key === key);
        const accountOf = (p: MatchView['players'][number]) => (p.player_id == null ? undefined : users.get(p.player_id));
        const authorSide = match.created_by ? match.players.find(p => accountOf(p) === match.created_by)?.side : undefined;
        const asked = new Set<string>();
        if (match.status === 'completed' && match.winner && match.tournament_id == null && match.match_date >= oldest) {
            for (const p of match.players) {
                const account = accountOf(p);
                if (account && account !== match.created_by && p.side !== authorSide) asked.add(account);
            }
        }
        const state = answers.some(r => r.status === 'disputed') ? 'disputed' : answers.length ? 'confirmed' : asked.size ? 'pending' : 'none';
        out.set(match.match_id, {
            match, key, state, asked, answers,
            outdated: new Set(reviews.filter(r => r.result_key !== key).map(r => r.user_id)),
        });
    }
    return out;
}

async function isAdmin(teamId: string, userId: string): Promise<boolean> {
    const { rows } = await pool.query('select app_is_admin($1::uuid, $2::uuid) as ok', [teamId, userId]);
    return !!rows[0]?.ok;
}

async function loadForMember(id: string, userId: string): Promise<MatchConfirmation> {
    const matchId = Number(id);
    const c = Number.isSafeInteger(matchId) && matchId > 0 ? (await loadConfirmations([matchId])).get(matchId) : undefined;
    const { rows } = c ? await pool.query('select app_is_member($1::uuid, $2::uuid) as ok', [c.match.team_id, userId]) : { rows: [] };
    if (!c || !rows[0]?.ok) throw new ApiError(404, 'Match not found', 'not_found');
    return c;
}

const forClient = (c: MatchConfirmation, userId: string, admin: boolean) => ({
    key: c.key,
    state: c.state,
    can_answer: c.asked.has(userId),
    can_settle: admin && c.state === 'disputed',
    my_answer: c.answers.find(r => r.user_id === userId)?.status ?? null,
    answers: c.answers.map(({ name, status, note, created_at }) => ({ name, status, note, created_at })),
});

export async function registerConfirmationRoutes(app: FastifyInstance) {
    app.get('/api/matches/:id/confirmation', async request => {
        const userId = await requireUser(request);
        const c = await loadForMember((request.params as { id: string }).id, userId);
        return { data: forClient(c, userId, await isAdmin(c.match.team_id, userId)) };
    });

    app.post('/api/matches/:id/confirmation', async request => {
        const userId = await requireUser(request);
        const body = (request.body ?? {}) as { status?: unknown; note?: unknown; key?: unknown };
        const { status } = body;
        if (status !== 'confirmed' && status !== 'disputed') throw new ApiError(400, 'Invalid status');
        const note = status === 'disputed' && typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;
        const c = await loadForMember((request.params as { id: string }).id, userId);
        const { match } = c;
        const admin = await isAdmin(match.team_id, userId);
        const settles = admin && status === 'confirmed' && c.state === 'disputed';
        if (!c.asked.has(userId) && !settles) throw new ApiError(403, 'Only the other side can confirm this result', '42501');
        if (body.key !== c.key) throw new ApiError(409, 'The result was changed in the meantime. Check it again.', 'conflict');

        const client = await pool.connect();
        try {
            await client.query('begin');
            // An admin who keeps the result closes the reports about it
            if (settles) await client.query("delete from match_confirmations where match_id = $1 and status = 'disputed'", [match.match_id]);
            await client.query(
                `insert into match_confirmations (match_id, user_id, status, note, result_key) values ($1, $2, $3, $4, $5)
                 on conflict (match_id, user_id) do update
                 set status = excluded.status, note = excluded.note, result_key = excluded.result_key, created_at = now()`,
                [match.match_id, userId, status, note, c.key]
            );
            await client.query('commit');
        } catch (err) {
            await client.query('rollback');
            throw err;
        } finally {
            client.release();
        }
        void logActivity(request, { userId, action: `match.${status}`, entity: 'matches', entityId: String(match.match_id), teamId: match.team_id });
        if (status === 'disputed') void notifyDispute(match, userId, note, c.key);
        else if (settles) {
            const reporters = c.answers.filter(r => r.status === 'disputed' && r.user_id !== userId).map(r => r.user_id);
            void notifySettled(match, reporters, c.key);
        }
        const after = await loadForMember(String(match.match_id), userId);
        return { data: forClient(after, userId, admin) };
    });

    app.get('/api/confirmations', async request => {
        const userId = await requireUser(request);
        const { rows } = await pool.query(
            `select m.match_id from matches m
             where m.status = 'completed' and m.tournament_id is null and m.match_date >= $2::date and app_is_member(m.team_id, $1::uuid)
               and (exists (select 1 from match_players mp join players p on p.player_id = mp.player_id
                            where mp.match_id = m.match_id and p.user_id = $1)
                    or ((m.created_by = $1 or app_is_admin(m.team_id, $1::uuid))
                        and exists (select 1 from match_confirmations c where c.match_id = m.match_id and c.status = 'disputed')))
             order by m.match_date desc, m.match_id desc limit 100`,
            [userId, addDays(localParts().date, -ASK_DAYS)]
        );
        const ids = rows.map(r => Number(r.match_id));
        const found = await loadConfirmations(ids);
        const { rows: adminOf } = await pool.query(
            "select team_id from team_members where user_id = $1 and role = 'admin' and status = 'approved' and coalesce(is_active, true)",
            [userId]
        );
        const adminTeams = new Set(adminOf.map(r => r.team_id));
        const items = ids.flatMap(id => {
            const c = found.get(id);
            if (!c) return [];
            const mine = c.match.created_by === userId || adminTeams.has(c.match.team_id);
            const kind = c.state === 'disputed' && mine ? 'disputed' : c.state === 'pending' && c.asked.has(userId) ? 'confirm' : null;
            if (!kind) return [];
            const side = (s: 'A' | 'B') => c.match.players.filter(p => p.side === s).map(p => p.name).join(' & ');
            const score = c.match.sets.length ? c.match.sets.map(([a, b]) => `${a}-${b}`).join(' ') : c.match.score_line;
            return [{ match_id: id, kind, match_date: c.match.match_date, side_a: side('A'), side_b: side('B'), winner: c.match.winner, score }];
        });
        return { data: items };
    });
}
