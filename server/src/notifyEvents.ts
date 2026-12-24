/**
 * What creates notifications.
 *
 *  - Writes through /api/query queue a check (queueFromWrite) instead of
 *    notifying at once: a result is often saved in several steps (match, sets,
 *    then the Elo recalculation), so the worker looks at the match a little
 *    later, when it is complete.
 *  - Ranking changes are worked out around each Elo recalculation.
 *  - Team membership changes are notified straight from team.ts.
 *  - Tournament reminders are found by the worker (tournamentReminders).
 */
import { pool } from './db.js';
import type { QueryRequest } from './query.js';
import { notify, type NewNotification } from './notify.js';
import { loadConfirmations } from './confirmations.js';
import { addDays, linkedUsers, loadMatch, localParts, resultFor, scoreFor, shortDate, teamStandings, type MatchView, type Standing } from './notifyData.js';

/** Seconds to wait after the last change to a match before notifying. */
export const MATCH_DELAY_SECONDS = Number(process.env.NOTIFY_MATCH_DELAY_SECONDS ?? 90);

export async function queueJob(kind: string, ref: string | number, delaySeconds = 0): Promise<void> {
    // A newer change moves the check later (debounce).
    await pool.query(
        `insert into notification_jobs (kind, ref, run_after) values ($1, $2, now() + make_interval(secs => $3))
         on conflict (kind, ref) do update set run_after = excluded.run_after`,
        [kind, String(ref), delaySeconds]
    );
}

/** Called after every write through /api/query. Never throws. */
export async function queueFromWrite(req: QueryRequest, ids: unknown[]): Promise<void> {
    try {
        if (req.action === 'delete' || !ids.length) return;
        const list = ids.map(String).slice(0, 500);
        let matchIds: string[] = [];
        if (req.table === 'matches') matchIds = list;
        else if (req.table === 'sets' || req.table === 'match_players') {
            const pk = req.table === 'sets' ? 'set_id' : 'match_player_id';
            const { rows } = await pool.query(`select distinct match_id from ${req.table} where ${pk} = any($1::bigint[])`, [list]);
            matchIds = rows.map(r => String(r.match_id));
        } else if (req.table === 'tournaments' && req.action === 'insert') {
            for (const id of list) await queueJob('tournament_new', id, Math.min(30, MATCH_DELAY_SECONDS));
        } else if (req.table === 'team_members' && (req.action === 'insert' || req.action === 'upsert')) {
            for (const id of list) await queueJob('join_request', id, 0);
        }
        for (const id of matchIds) await queueJob('match', id, MATCH_DELAY_SECONDS);
    } catch (err) {
        console.error('notification queue failed', err);
    }
}

export async function runJob(kind: string, ref: string): Promise<void> {
    if (kind === 'match') return matchResult(Number(ref));
    if (kind === 'tournament_new') return tournamentNew(Number(ref));
    if (kind === 'join_request') return joinRequest(ref);
}

async function matchResult(matchId: number) {
    const confirmation = (await loadConfirmations([matchId])).get(matchId);
    const m = confirmation?.match;
    if (!m || m.status !== 'completed' || !m.winner) return;
    const ids = m.players.map(p => p.player_id).filter((x): x is number => x != null);
    const users = await linkedUsers(ids);
    if (!users.size) return;
    const { rows: deltas } = await pool.query('select player_id, delta::float8 as delta from rating_history where match_id = $1', [matchId]);
    const deltaBy = new Map(deltas.map(r => [Number(r.player_id), Number(r.delta)]));
    const items: NewNotification[] = [];
    for (const [playerId, userId] of users) {
        const r = resultFor(m, playerId);
        if (!r) continue;
        const vs = r.opponents.join(' / ') || 'opponent';
        const won = r.result === 'win';
        const delta = deltaBy.get(playerId);
        const elo = delta != null && Math.abs(delta) >= 0.05 ? ` Elo ${delta > 0 ? '+' : ''}${delta.toFixed(1)}.` : '';
        const ask = confirmation.state === 'pending' && confirmation.asked.has(userId);
        // Someone who answered about an earlier version is asked again about the corrected one
        const corrected = ask && confirmation.outdated.has(userId);
        items.push({
            userId,
            teamId: m.team_id,
            type: 'match_result',
            dedupeKey: corrected ? `match:${matchId}:${confirmation.key}` : `match:${matchId}`,
            replaceUnread: true,
            title: `${corrected ? 'Corrected: ' : ''}${won ? 'You won' : 'You lost'} ${r.score} vs ${vs}`.trim(),
            body: `${shortDate(r.match_date)}${r.tournament_name ? ` · ${r.tournament_name}` : ''}${r.partners.length ? ` · with ${r.partners.join(', ')}` : ''}.${elo}${ask ? ' Is this right? Open the match to confirm it or report a mistake.' : ''}`,
            link: `/dashboard/matches/${matchId}`,
            data: { match_id: matchId, player_id: playerId, result: r.result, score: r.score, elo_delta: delta ?? null },
        });
    }
    await notify(items);
}

/** A player reported a mistake: to whoever entered the match and the team admins. Never throws. */
export async function notifyDispute(m: MatchView, reporterId: string, note: string | null, key: string): Promise<void> {
    try {
        const { rows } = await pool.query(
            `select tm.user_id, (select coalesce(nullif(full_name, ''), 'A player') from app_users where id = $2) as reporter
             from team_members tm where tm.team_id = $1 and tm.status = 'approved' and coalesce(tm.is_active, true)
               and (tm.role = 'admin' or tm.user_id = $3) and tm.user_id <> $2`,
            [m.team_id, reporterId, m.created_by]
        );
        await notify(
            rows.map(r => ({
                userId: r.user_id,
                teamId: m.team_id,
                type: 'match_dispute' as const,
                dedupeKey: `dispute:${m.match_id}:${reporterId}:${key}`,
                title: `${r.reporter} says a result is wrong`,
                body: `${matchLine(m)}${note ? `\n“${note}”` : ''}`,
                link: `/dashboard/matches/${m.match_id}`,
                data: { match_id: m.match_id },
            }))
        );
    } catch (err) {
        console.error('dispute notification failed', err);
    }
}

/** An admin kept the result: to the players who reported it. Never throws. */
export async function notifySettled(m: MatchView, reporters: string[], key: string): Promise<void> {
    try {
        await notify(
            reporters.map(userId => ({
                userId,
                teamId: m.team_id,
                type: 'match_dispute' as const,
                dedupeKey: `settled:${m.match_id}:${key}`,
                title: 'A team admin checked the result and kept it',
                body: matchLine(m),
                link: `/dashboard/matches/${m.match_id}`,
                data: { match_id: m.match_id },
            }))
        );
    } catch (err) {
        console.error('dispute notification failed', err);
    }
}

function matchLine(m: MatchView): string {
    const side = (s: 'A' | 'B') => m.players.filter(p => p.side === s).map(p => p.name).join(' & ');
    return `${side('A')} vs ${side('B')} ${scoreFor(m, 'A')} · ${shortDate(m.match_date)}`;
}

async function tournamentNew(id: number) {
    const { rows } = await pool.query(
        `select id, team_id, name, to_char(event_date, 'YYYY-MM-DD') as event_date, location, created_by from tournaments where id = $1`,
        [id]
    );
    const t = rows[0];
    if (!t) return;
    const { rows: members } = await pool.query(
        `select user_id from team_members where team_id = $1 and status = 'approved' and coalesce(is_active, true)
         and user_id is distinct from $2`,
        [t.team_id, t.created_by]
    );
    await notify(
        members.map(mb => ({
            userId: mb.user_id,
            teamId: t.team_id,
            type: 'tournament_new' as const,
            dedupeKey: `tournament_new:${t.id}`,
            title: `New tournament: ${t.name}`,
            body: `${shortDate(t.event_date)}${t.location ? ` · ${t.location}` : ''}`,
            link: `/dashboard/tournaments/${t.id}`,
            data: { tournament_id: Number(t.id) },
        }))
    );
}

async function joinRequest(membershipId: string) {
    const { rows } = await pool.query(
        `select tm.id, tm.team_id, tm.status, coalesce(nullif(u.full_name, ''), u.email::text) as who, t.name as team_name
         from team_members tm join app_users u on u.id = tm.user_id join teams t on t.id = tm.team_id where tm.id = $1`,
        [membershipId]
    );
    const r = rows[0];
    if (!r || r.status !== 'pending') return;
    const { rows: admins } = await pool.query(
        "select user_id from team_members where team_id = $1 and status = 'approved' and role = 'admin' and coalesce(is_active, true)",
        [r.team_id]
    );
    await notify(
        admins.map(a => ({
            userId: a.user_id,
            teamId: r.team_id,
            type: 'join_request' as const,
            dedupeKey: `join:${r.id}`,
            title: `${r.who} asked to join ${r.team_name}`,
            body: 'Approve or decline the request on the Team Admin page.',
            link: '/dashboard/team/admin',
            data: { membership_id: r.id },
        }))
    );
}

/** Someone was added to a team or their request was approved. Never throws. */
export async function notifyTeamJoined(userId: string, teamId: string, role: string): Promise<void> {
    try {
        const { rows } = await pool.query('select name from teams where id = $1', [teamId]);
        if (!rows[0]) return;
        await notify([
            {
                userId,
                teamId,
                type: 'team_joined',
                dedupeKey: `team:${teamId}:${localParts().date}`,
                title: `You're in ${rows[0].name}`,
                body: `You can now see the team's matches, rankings and tournaments${role === 'viewer' ? ' (read only)' : ''}.`,
                link: '/dashboard',
                data: { team_id: teamId, role },
            },
        ]);
    } catch (err) {
        console.error('team notification failed', err);
    }
}

// ---------------------------------------------------------------------
// Running a tournament (called from tournaments.ts). None of these throw.
// ---------------------------------------------------------------------
const ENTRY_STATUS: Record<string, string> = {
    pending: 'is waiting for the organiser',
    confirmed: 'is confirmed',
    waitlist: 'is on the waiting list',
    withdrawn: 'was withdrawn',
    declined: 'was not accepted',
};

/** 'new': tells the organisers someone registered. Otherwise tells the entry's own people about its status. */
export async function notifyEntry(tournamentId: number, pairId: number, kind: 'new' | 'confirmed' | 'status'): Promise<void> {
    try {
        const { rows } = await pool.query(
            `select t.team_id, t.name, t.created_by, p.status, p.player1_id, p.player2_id, p.player1_name, p.player2_name, e.name as event_name, k.user_id
             from tournament_pairs p join tournaments t on t.id = p.tournament_id join tournament_events e on e.id = p.event_id
             left join tournament_entry_contacts k on k.pair_id = p.id where p.id = $1 and t.id = $2`,
            [pairId, tournamentId]
        );
        const r = rows[0];
        if (!r) return;
        const names = [r.player1_name, r.player2_name].filter(Boolean).join(' & ');
        const link = `/dashboard/tournaments/${tournamentId}`;
        if (kind === 'new') {
            const { rows: admins } = await pool.query(
                `select user_id from team_members where team_id = $1 and status = 'approved' and coalesce(is_active, true)
                   and (role = 'admin' or (user_id = $2 and role = 'member')) and user_id is distinct from $3`,
                [r.team_id, r.created_by, r.user_id]
            );
            await notify(
                admins.map(a => ({
                    userId: a.user_id,
                    teamId: r.team_id,
                    type: 'tournament_entry' as const,
                    dedupeKey: `entry:${pairId}`,
                    title: `${names} registered for ${r.event_name}`,
                    body: `${r.name}. ${r.status === 'pending' ? 'Waiting for your approval.' : r.status === 'waitlist' ? 'On the waiting list.' : 'Confirmed.'}`,
                    link: `${link}?tab=entries`,
                    data: { tournament_id: tournamentId, pair_id: pairId },
                }))
            );
            return;
        }
        const users = await linkedUsers([r.player1_id, r.player2_id].filter((x: unknown) => x != null).map(Number));
        const people = new Set([...users.values(), ...(r.user_id ? [r.user_id as string] : [])]);
        await notify(
            [...people].map(userId => ({
                userId,
                teamId: r.team_id,
                type: 'tournament_status' as const,
                dedupeKey: `entry_status:${pairId}:${r.status}`,
                title: `${r.event_name}: your entry ${ENTRY_STATUS[r.status] ?? r.status}`,
                body: `${names} · ${r.name}`,
                link,
                data: { tournament_id: tournamentId, pair_id: pairId, status: r.status },
            }))
        );
    } catch (err) {
        console.error('entry notification failed', err);
    }
}

/** "Go to court 2": to the players of a match that was just called. */
export async function notifyMatchCalled(matchId: number, court: string): Promise<void> {
    try {
        const m = await loadMatch(matchId);
        if (!m || m.status !== 'in_progress') return;
        const side = (s: 'A' | 'B') => m.players.filter(p => p.side === s).map(p => p.name).join(' & ');
        const users = await linkedUsers(m.players.map(p => p.player_id).filter((x): x is number => x != null));
        await notify(
            [...new Set(users.values())].map(userId => ({
                userId,
                teamId: m.team_id,
                type: 'match_called' as const,
                dedupeKey: `called:${matchId}:${court}`,
                replaceUnread: true,
                title: `Your match is on court ${court} now`,
                body: `${side('A')} vs ${side('B')}${m.tournament_name ? ` · ${m.tournament_name}` : ''}`,
                link: `/dashboard/tournaments/${m.tournament_id}`,
                data: { match_id: matchId, court },
            }))
        );
    } catch (err) {
        console.error('court call notification failed', err);
    }
}

/** Champions announced: to the whole team, once per tournament. */
export async function notifyResultsPublished(tournamentId: number): Promise<void> {
    try {
        const { rows } = await pool.query('select id, team_id, name from tournaments where id = $1', [tournamentId]);
        const t = rows[0];
        if (!t) return;
        const { rows: champs } = await pool.query(
            `select e.name as event, concat_ws(' & ', p.player1_name, p.player2_name) as names
             from tournament_events e cross join lateral jsonb_to_recordset(e.results) as r(place int, pair_id bigint)
             join tournament_pairs p on p.id = r.pair_id and p.event_id = e.id
             where e.tournament_id = $1 and r.place = 1 order by e.position, e.id`,
            [tournamentId]
        );
        const { rows: members } = await pool.query(
            "select user_id from team_members where team_id = $1 and status = 'approved' and coalesce(is_active, true)",
            [t.team_id]
        );
        await notify(
            members.map(mb => ({
                userId: mb.user_id,
                teamId: t.team_id,
                type: 'tournament_results' as const,
                dedupeKey: `results:${t.id}`,
                title: `Final results: ${t.name}`,
                body: champs.map(c => `${c.event}: 🏆 ${c.names}`).join('\n') || null,
                link: `/dashboard/tournaments/${t.id}?tab=results`,
                data: { tournament_id: Number(t.id) },
            }))
        );
    } catch (err) {
        console.error('results notification failed', err);
    }
}

// ---------------------------------------------------------------------
// Ranking changes around an Elo recalculation
// ---------------------------------------------------------------------
export async function rankSnapshot(teamId: string): Promise<Map<number, Standing>> {
    return new Map((await teamStandings(teamId)).map(s => [s.player_id, s]));
}

/**
 * Notifies linked players whose place changed. While a ranking notification is
 * unread it is updated rather than repeated: "now #3 (was #5)" keeps the
 * place they last saw. Never throws.
 */
export async function notifyRankChanges(teamId: string, before: Map<number, Standing>): Promise<void> {
    try {
        const after = await rankSnapshot(teamId);
        const changed = [...after.values()].filter(s => before.get(s.player_id)?.rank !== s.rank);
        if (!changed.length) return;
        const users = await linkedUsers(changed.map(s => s.player_id));
        const today = localParts().date;
        for (const s of changed) {
            const userId = users.get(s.player_id);
            if (!userId) continue;
            // Earlier unread ranking notification for this player: take its starting place and replace it.
            const { rows: prev } = await pool.query(
                `delete from notifications where user_id = $1 and type = 'rank_change' and read_at is null
                   and (data->>'player_id')::bigint = $2 and email_status in ('none', 'pending', 'skipped', 'failed')
                 returning data`,
                [userId, s.player_id]
            );
            const from: number | null = prev.length ? (prev[0].data?.from ?? null) : (before.get(s.player_id)?.rank ?? null);
            if (from === s.rank) continue;
            const up = from == null || s.rank < from;
            const title = from == null ? `You're #${s.rank} in the ranking` : `${up ? 'Up' : 'Down'} to #${s.rank} in the ranking`;
            await notify([
                {
                    userId,
                    teamId,
                    type: 'rank_change',
                    dedupeKey: `rank:${s.player_id}:${today}:${from ?? 'new'}:${s.rank}`,
                    title,
                    body: from == null ? `Elo ${s.rating.toFixed(0)}. Welcome to the table!` : `You were #${from}. Elo now ${s.rating.toFixed(0)}.`,
                    link: '/dashboard/rankings',
                    data: { player_id: s.player_id, from, to: s.rank, rating: s.rating },
                },
            ]);
        }
    } catch (err) {
        console.error('ranking notification failed', err);
    }
}

// ---------------------------------------------------------------------
// The day before a tournament, from REMINDER_HOUR (local) on
// ---------------------------------------------------------------------
const REMINDER_HOUR = Number(process.env.NOTIFY_REMINDER_HOUR ?? 8);

export async function tournamentReminders(now = new Date()): Promise<void> {
    const local = localParts(now);
    if (local.hour < REMINDER_HOUR) return;
    const tomorrow = addDays(local.date, 1);
    const { rows } = await pool.query(
        `select t.id, t.team_id, t.name, to_char(t.event_date, 'YYYY-MM-DD') as event_date, t.location,
                to_char(t.start_time, 'HH24:MI') as start_time,
                array_remove(array_agg(distinct p.player1_id) || array_agg(distinct p.player2_id), null) as player_ids
         from tournaments t join tournament_pairs p on p.tournament_id = t.id
         where t.event_date = $1::date and t.status = 'scheduled' and p.status = 'confirmed'
         group by t.id`,
        [tomorrow]
    );
    for (const t of rows) {
        const users = await linkedUsers((t.player_ids as string[]).map(Number));
        await notify(
            [...new Set(users.values())].map(userId => ({
                userId,
                teamId: t.team_id,
                type: 'tournament_soon' as const,
                dedupeKey: `tournament_soon:${t.id}`,
                title: `Tomorrow: ${t.name}`,
                body: `${shortDate(t.event_date)}${t.start_time ? ` at ${t.start_time}` : ''}${t.location ? ` · ${t.location}` : ''}. Good luck!`,
                link: `/dashboard/tournaments/${t.id}`,
                data: { tournament_id: Number(t.id) },
            }))
        );
    }
}
