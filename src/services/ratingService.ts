import { supabase } from '../lib/supabaseClient';
import {
    computeRatingHistory,
    DbMatchForElo,
    EloRules,
    normalizeRules,
    RatingEvent,
    toEloMatch,
    EloMatchInput,
} from '../lib/elo';

const db = supabase as any;

export async function fetchEloRules(teamId: string): Promise<EloRules> {
    const { data, error } = await db
        .from('team_elo_settings')
        .select('rules')
        .eq('team_id', teamId)
        .maybeSingle();
    if (error) {
        // Table missing (migration not run yet) → fall back to defaults
        console.warn('Could not load Elo settings, using defaults:', error.message);
        return normalizeRules(null);
    }
    return normalizeRules(data?.rules);
}

export async function saveEloRules(teamId: string, rules: EloRules): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await db
        .from('team_elo_settings')
        .upsert({ team_id: teamId, rules, updated_at: new Date().toISOString(), updated_by: user?.id ?? null });
    if (error) throw error;
}

export async function fetchTeamMatchesForElo(teamId: string): Promise<DbMatchForElo[]> {
    const { data, error } = await db
        .from('matches')
        .select('match_id, match_date, completed_at, status, format, final_result, match_players(player_id, side), sets(games_side_a, games_side_b)')
        .eq('team_id', teamId)
        .eq('status', 'completed');
    if (error) throw error;
    return (data || []) as DbMatchForElo[];
}

export function buildEloInputs(matches: DbMatchForElo[]): EloMatchInput[] {
    return matches.map(toEloMatch).filter((m): m is EloMatchInput => m !== null);
}

export async function fetchRatingHistory(teamId: string): Promise<RatingEvent[]> {
    const pageSize = 1000;
    const all: RatingEvent[] = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await db
            .from('rating_history')
            .select('player_id, match_id, seq, kind, event_date, result, format, rating_before, rating_after, delta, k_factor')
            .eq('team_id', teamId)
            .order('seq', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = (data || []).map((r: any) => ({
            ...r,
            rating_before: Number(r.rating_before),
            rating_after: Number(r.rating_after),
            delta: Number(r.delta),
            k_factor: r.k_factor == null ? null : Number(r.k_factor),
        })) as RatingEvent[];
        all.push(...rows);
        if (rows.length < pageSize) break;
    }
    return all;
}

/**
 * Rebuild the team's whole rating history from its completed matches and
 * store it atomically. Returns the number of rows written.
 */
export async function recomputeTeamRatings(teamId: string): Promise<number> {
    const [rules, matches] = await Promise.all([fetchEloRules(teamId), fetchTeamMatchesForElo(teamId)]);
    const events = computeRatingHistory(buildEloInputs(matches), rules);
    const { data, error } = await db.rpc('replace_team_rating_history', {
        p_team_id: teamId,
        p_rows: events,
    });
    if (error) throw error;
    return (data as number) ?? events.length;
}

/**
 * Recompute ratings without failing the caller (e.g. saving a match must
 * succeed even if the Elo migration has not been applied yet).
 */
export async function recomputeTeamRatingsSafe(teamId: string | null | undefined): Promise<void> {
    if (!teamId) return;
    try {
        await recomputeTeamRatings(teamId);
    } catch (err) {
        console.error('Elo recompute failed:', err);
    }
}
