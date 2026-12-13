import { db } from '../lib/db';
import { recomputeTeamRatingsSafe } from './ratingService';
import { ScheduledGame, ScoreSet, TournamentScoring } from '../lib/tournament';

// Tournament rows are typed here rather than in types/db.ts.

export type TournamentStatus = 'scheduled' | 'in_progress' | 'completed';

export interface Tournament {
    id: number;
    team_id: string;
    name: string;
    event_date: string;
    location: string | null;
    surface: string;
    format: 'singles' | 'doubles';
    courts: number;
    start_time: string | null;
    slot_minutes: number;
    scoring: TournamentScoring | Record<string, unknown>;
    points_for_win: number;
    status: TournamentStatus;
    public_token: string | null;
    notes: string | null;
    poster_url?: string | null;
    rules?: string | null;
    prizes?: string | null;
    organizer?: string | null;
    contact?: string | null;
    created_at?: string;
}

/** Poster and info fields, edited together on the Info tab. */
export interface TournamentInfoInput {
    poster_url: string | null;
    rules: string | null;
    prizes: string | null;
    organizer: string | null;
    contact: string | null;
}

export interface TournamentPair {
    id: number;
    tournament_id?: number;
    seed: number;
    player1_id: number | null;
    player1_name: string;
    player2_id: number | null;
    player2_name: string | null;
}

export interface TournamentSet {
    set_number: number;
    games_side_a: number;
    games_side_b: number;
    tiebreak_score: string | null;
}

export interface TournamentMatch {
    match_id: number;
    round_no: number | null;
    match_no: number | null;
    scheduled_time: string | null;
    court: string | null;
    pair_a_id: number | null;
    pair_b_id: number | null;
    status: TournamentStatus;
    final_result: string | null;
    score_line: string | null;
    sets: TournamentSet[];
}

export interface TournamentBundle {
    tournament: Tournament;
    pairs: TournamentPair[];
    matches: TournamentMatch[];
}

export interface TournamentListItem extends Tournament {
    pair_count: number;
    match_count: number;
    completed_count: number;
}

export interface PairInput {
    seed: number;
    player1_id: number | null;
    player1_name: string;
    player2_id: number | null;
    player2_name: string | null;
}

export interface NewTournamentInput {
    name: string;
    event_date: string;
    location: string | null;
    surface: string;
    format: 'singles' | 'doubles';
    courts: number;
    start_time: string | null;
    slot_minutes: number;
    scoring: TournamentScoring;
    points_for_win: number;
    notes: string | null;
    poster_url?: string | null;
    rules?: string | null;
    prizes?: string | null;
    organizer?: string | null;
    contact?: string | null;
}

const MATCH_COLUMNS =
    'match_id, round_no, match_no, scheduled_time, court, pair_a_id, pair_b_id, status, final_result, score_line, sets(set_number, games_side_a, games_side_b, tiebreak_score)';

function sortMatches(matches: TournamentMatch[]): TournamentMatch[] {
    return matches
        .map(m => ({ ...m, sets: (m.sets || []).slice().sort((a, b) => a.set_number - b.set_number) }))
        .sort((a, b) => (a.match_no ?? 0) - (b.match_no ?? 0));
}

export async function listTournaments(teamId: string): Promise<TournamentListItem[]> {
    const { data, error } = await db
        .from('tournaments')
        .select('*, tournament_pairs(id), matches(match_id, status)')
        .eq('team_id', teamId)
        .order('event_date', { ascending: false });
    if (error) throw error;
    return (data || []).map((t: any) => ({
        ...t,
        pair_count: t.tournament_pairs?.length ?? 0,
        match_count: t.matches?.length ?? 0,
        completed_count: (t.matches || []).filter((m: any) => m.status === 'completed').length,
    }));
}

export async function fetchTournament(teamId: string, id: number): Promise<TournamentBundle> {
    const { data: tournament, error } = await db
        .from('tournaments')
        .select('*')
        .eq('id', id)
        .eq('team_id', teamId)
        .single();
    if (error) throw error;
    const [{ data: pairs, error: pairsError }, { data: matches, error: matchesError }] = await Promise.all([
        db.from('tournament_pairs').select('*').eq('tournament_id', id).order('seed'),
        db.from('matches').select(MATCH_COLUMNS).eq('tournament_id', id).eq('team_id', teamId),
    ]);
    if (pairsError) throw pairsError;
    if (matchesError) throw matchesError;
    return { tournament, pairs: pairs || [], matches: sortMatches(matches || []) };
}

export async function fetchPublicTournament(token: string): Promise<TournamentBundle | null> {
    const { data, error } = await db.rpc('get_public_tournament', { p_token: token });
    if (error) throw error;
    if (!data) return null;
    return {
        tournament: data.tournament,
        pairs: data.pairs || [],
        matches: sortMatches(data.matches || []),
    };
}

function playersForPair(pair: PairInput | TournamentPair, side: 'A' | 'B', matchId: number) {
    const list = [
        { player_id: pair.player1_id, display_name: pair.player1_name },
        ...(pair.player2_name || pair.player2_id ? [{ player_id: pair.player2_id, display_name: pair.player2_name || '' }] : []),
    ];
    return list.map((p, i) => ({
        match_id: matchId,
        player_id: p.player_id,
        display_name: p.display_name,
        side,
        role: side === 'A' ? (i === 0 ? 'player' : 'partner') : `opponent_${i + 1}`,
        is_tracked: side === 'A',
    }));
}

/** Creates the tournament, its pairs and every scheduled match. */
export async function createTournament(
    teamId: string,
    input: NewTournamentInput,
    pairs: PairInput[],
    games: ScheduledGame[]
): Promise<number> {
    const { data: { user } } = await db.auth.getUser();
    const { data: created, error } = await db
        .from('tournaments')
        .insert({ ...input, team_id: teamId, created_by: user?.id ?? null })
        .select('id')
        .single();
    if (error) throw error;
    const tournamentId: number = created.id;

    try {
        const { data: pairRows, error: pairError } = await db
            .from('tournament_pairs')
            .insert(pairs.map(p => ({ ...p, tournament_id: tournamentId })))
            .select('*');
        if (pairError) throw pairError;
        const pairBySeed = new Map<number, TournamentPair>((pairRows as TournamentPair[]).map(p => [p.seed, p]));

        if (games.length > 0) {
            const matchRows = games.map(g => ({
                team_id: teamId,
                tournament_id: tournamentId,
                match_date: input.event_date,
                location: input.location,
                surface: input.surface,
                format: input.format,
                tournament_name: input.name,
                match_type: 'tournament',
                status: 'scheduled',
                round_no: g.round,
                match_no: g.matchNo,
                scheduled_time: g.time || null,
                court: g.court || null,
                pair_a_id: pairBySeed.get(g.seedA)?.id ?? null,
                pair_b_id: pairBySeed.get(g.seedB)?.id ?? null,
            }));
            const { data: insertedMatches, error: matchError } = await db
                .from('matches')
                .insert(matchRows)
                .select('match_id, match_no');
            if (matchError) throw matchError;

            const byNo = new Map<number, number>((insertedMatches as any[]).map(m => [m.match_no, m.match_id]));
            const playerRows = games.flatMap(g => {
                const matchId = byNo.get(g.matchNo)!;
                const a = pairBySeed.get(g.seedA);
                const b = pairBySeed.get(g.seedB);
                return [...(a ? playersForPair(a, 'A', matchId) : []), ...(b ? playersForPair(b, 'B', matchId) : [])];
            });
            if (playerRows.length > 0) {
                const { error: mpError } = await db.from('match_players').insert(playerRows);
                if (mpError) throw mpError;
            }
        }
    } catch (err) {
        // Roll back: deleting the tournament cascades to pairs and matches
        await db.from('tournaments').delete().eq('id', tournamentId);
        throw err;
    }
    return tournamentId;
}

export async function updateTournament(id: number, patch: Partial<NewTournamentInput> & { public_token?: string | null }): Promise<void> {
    const { error } = await db
        .from('tournaments')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id);
    if (error) throw error;

    // Keep the matches' copies of the shared fields in step
    const matchPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) matchPatch.tournament_name = patch.name;
    if (patch.event_date !== undefined) matchPatch.match_date = patch.event_date;
    if (patch.location !== undefined) matchPatch.location = patch.location;
    if (patch.surface !== undefined) matchPatch.surface = patch.surface;
    if (Object.keys(matchPatch).length > 0) {
        const { error: mErr } = await db.from('matches').update(matchPatch).eq('tournament_id', id);
        if (mErr) throw mErr;
    }
}

export async function setPublicLink(id: number, enabled: boolean): Promise<string | null> {
    const token = enabled ? crypto.randomUUID() : null;
    const { error } = await db.from('tournaments').update({ public_token: token }).eq('id', id);
    if (error) throw error;
    return token;
}

export async function deleteTournament(teamId: string, id: number): Promise<void> {
    const { error } = await db.from('tournaments').delete().eq('id', id).eq('team_id', teamId);
    if (error) throw error;
    await recomputeTeamRatingsSafe(teamId);
}

export async function updateMatchSlot(
    matchId: number,
    patch: { scheduled_time?: string | null; court?: string | null; round_no?: number; match_no?: number }
): Promise<void> {
    const { error } = await db.from('matches').update(patch).eq('match_id', matchId);
    if (error) throw error;
}

/** Changes the players of a pair, also in every match the pair plays. */
export async function updatePair(teamId: string, pair: TournamentPair, matches: TournamentMatch[]): Promise<void> {
    const { error } = await db
        .from('tournament_pairs')
        .update({
            player1_id: pair.player1_id,
            player1_name: pair.player1_name,
            player2_id: pair.player2_id,
            player2_name: pair.player2_name,
        })
        .eq('id', pair.id);
    if (error) throw error;

    for (const m of matches) {
        const side = m.pair_a_id === pair.id ? 'A' : m.pair_b_id === pair.id ? 'B' : null;
        if (!side) continue;
        const { error: delError } = await db.from('match_players').delete().eq('match_id', m.match_id).eq('side', side);
        if (delError) throw delError;
        const { error: insError } = await db.from('match_players').insert(playersForPair(pair, side, m.match_id));
        if (insError) throw insError;
    }
    if (matches.some(m => m.status === 'completed' && (m.pair_a_id === pair.id || m.pair_b_id === pair.id))) {
        await recomputeTeamRatingsSafe(teamId);
    }
}

async function refreshTournamentStatus(tournamentId: number): Promise<void> {
    const { data } = await db.from('matches').select('status').eq('tournament_id', tournamentId);
    const list = (data || []) as { status: string }[];
    const done = list.filter(m => m.status === 'completed').length;
    const status: TournamentStatus = done === 0 ? 'scheduled' : done === list.length ? 'completed' : 'in_progress';
    await db.from('tournaments').update({ status, updated_at: new Date().toISOString() }).eq('id', tournamentId);
}

/** Saves (or overwrites) the result of a tournament match and updates Elo. */
export async function recordResult(
    teamId: string,
    tournamentId: number,
    matchId: number,
    sets: ScoreSet[],
    winner: 'A' | 'B'
): Promise<void> {
    const { error: delError } = await db.from('sets').delete().eq('match_id', matchId);
    if (delError) throw delError;
    if (sets.length > 0) {
        const { error: setError } = await db.from('sets').insert(
            sets.map((s, i) => ({
                match_id: matchId,
                set_number: i + 1,
                games_side_a: s.a,
                games_side_b: s.b,
                tiebreak_played: s.tiebreak != null || Math.abs(s.a - s.b) === 1,
                tiebreak_score: s.tiebreak,
                notes: null,
            }))
        );
        if (setError) throw setError;
    }
    const now = new Date().toISOString();
    const { error } = await db
        .from('matches')
        .update({
            status: 'completed',
            final_result: winner === 'A' ? 'win' : 'loss',
            score_line: sets.map(s => `${s.a}-${s.b}${s.tiebreak ? `(${s.tiebreak})` : ''}`).join(' '),
            completed_at: now,
        })
        .eq('match_id', matchId);
    if (error) throw error;
    await refreshTournamentStatus(tournamentId);
    await recomputeTeamRatingsSafe(teamId);
}

/** Removes a result so the match is back on the schedule. */
export async function clearResult(teamId: string, tournamentId: number, matchId: number): Promise<void> {
    const { error: delError } = await db.from('sets').delete().eq('match_id', matchId);
    if (delError) throw delError;
    const { error } = await db
        .from('matches')
        .update({ status: 'scheduled', final_result: null, score_line: null, completed_at: null, started_at: null })
        .eq('match_id', matchId);
    if (error) throw error;
    await refreshTournamentStatus(tournamentId);
    await recomputeTeamRatingsSafe(teamId);
}
