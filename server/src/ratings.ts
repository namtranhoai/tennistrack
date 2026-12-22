/**
 * Elo ratings are worked out here, never by the browser: the whole history of a
 * team is rebuilt from its finished matches. The engine (elo.ts) is a copy of
 * src/lib/elo.ts, because this image only contains server/. Edit that file and
 * copy it here; the API tests fail when the two differ.
 */
import { pool } from './db.js';
import { computeRatingHistory, normalizeRules, toEloMatch, type DbMatchForElo, type EloMatchInput } from './elo.js';
import { notifyRankChanges, rankSnapshot } from './notifyEvents.js';

/** Rebuilds the team's rating history and returns the number of rows. */
export async function recomputeRatings(teamId: string): Promise<number> {
    const ranksBefore = await rankSnapshot(teamId);
    const client = await pool.connect();
    let count: number;
    try {
        await client.query('begin');
        // One at a time per team. The matches are read after the lock, so whoever
        // comes last sees every match that was saved before.
        await client.query("select pg_advisory_xact_lock(hashtextextended('ratings:' || $1, 0))", [teamId]);
        const { rows: settings } = await client.query('select rules from team_elo_settings where team_id = $1', [teamId]);
        const { rows } = await client.query<{ m: DbMatchForElo }>(
            `select jsonb_build_object(
                 'match_id', m.match_id, 'match_date', m.match_date, 'completed_at', m.completed_at, 'status', m.status,
                 'format', m.format, 'final_result', m.final_result,
                 'match_players', (select coalesce(jsonb_agg(jsonb_build_object('player_id', mp.player_id, 'side', mp.side)
                                                             order by mp.match_player_id), '[]')
                                   from match_players mp where mp.match_id = m.match_id),
                 'sets', (select coalesce(jsonb_agg(jsonb_build_object('games_side_a', s.games_side_a, 'games_side_b', s.games_side_b)), '[]')
                          from sets s where s.match_id = m.match_id)) as m
             from matches m
             where m.team_id = $1 and m.status = 'completed' and m.result_type <> 'walkover'`, // walkover: nobody played
            [teamId]
        );
        const inputs = rows.map(r => toEloMatch(r.m)).filter((m): m is EloMatchInput => m !== null);
        const events = computeRatingHistory(inputs, normalizeRules(settings[0]?.rules));
        const saved = await client.query('select replace_team_rating_history($1::uuid, $2::jsonb) as n', [teamId, JSON.stringify(events)]);
        count = saved.rows[0].n;
        await client.query('commit');
    } catch (err) {
        await client.query('rollback');
        throw err;
    } finally {
        client.release();
    }
    void notifyRankChanges(teamId, ranksBefore);
    return count;
}

/** For saves that must succeed even when the ratings can't be rebuilt. */
export async function recomputeRatingsSafe(teamId: string): Promise<void> {
    try {
        await recomputeRatings(teamId);
    } catch (err) {
        console.error('rating recompute failed', err);
    }
}
