import { tr } from '../lib/i18n';
import { api, db } from '../lib/db';
import { unwrap } from '../lib/query';
import { recomputeTeamRatingsSafe } from './ratingService';
import { Draw, DrawType, EventPlace, pendingQualifiers, PlannedMatch, ScheduledGame, ScoreSet, TournamentScoring } from '../lib/tournament';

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
    created_by?: string | null;
    /** Last day; null = one day */
    end_date?: string | null;
    /** No match starts after this time */
    day_end?: string | null;
    registration_open?: boolean;
    registration_deadline?: string | null;
    /** auto: a place is confirmed at once (or put on the waiting list); manual: the organiser approves */
    registration_mode?: 'auto' | 'manual';
    registration_info?: string | null;
    results_published_at?: string | null;
}

export type EventCategory = 'open' | 'men' | 'women' | 'mixed';

/** One competition inside a tournament (men's doubles, mixed...). */
export interface TournamentEvent {
    id: number;
    tournament_id?: number;
    position: number;
    name: string;
    format: 'singles' | 'doubles';
    category: EventCategory;
    draw_type: DrawType;
    settings: Record<string, unknown>;
    scoring: TournamentScoring | Record<string, unknown>;
    points_for_win: number;
    slot_minutes: number;
    max_entries: number | null;
    fee: string | null;
    eligibility: string | null;
    drawn_at: string | null;
    /** Official places, once published */
    results: EventPlace[] | null;
}

export type EventInput = Omit<TournamentEvent, 'id' | 'tournament_id' | 'drawn_at' | 'results'>;

export type EntryStatus = 'pending' | 'confirmed' | 'waitlist' | 'withdrawn' | 'declined';

/** Poster and info fields, edited together on the Info tab. */
export interface TournamentInfoInput {
    poster_url: string | null;
    rules: string | null;
    prizes: string | null;
    organizer: string | null;
    contact: string | null;
}

/** An entry in an event: one player, or a pair. */
export interface TournamentPair {
    id: number;
    tournament_id?: number;
    event_id: number | null;
    seed: number | null;
    status: EntryStatus;
    group_no: number | null;
    paid?: boolean;
    checked_in_at?: string | null;
    created_at?: string;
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
    match_date: string | null;
    event_id: number | null;
    stage: 'group' | 'knockout' | 'third_place' | null;
    group_no: number | null;
    bracket_round: number | null;
    bracket_pos: number | null;
    next_match_id: number | null;
    next_slot: 'A' | 'B' | null;
    loser_next_match_id: number | null;
    loser_next_slot: 'A' | 'B' | null;
    source_a: string | null;
    source_b: string | null;
    result_type: 'normal' | 'walkover' | 'retired';
    started_at: string | null;
}

export interface TournamentBundle {
    tournament: Tournament;
    events: TournamentEvent[];
    pairs: TournamentPair[];
    matches: TournamentMatch[];
}

export interface TournamentListItem extends Tournament {
    pair_count: number;
    match_count: number;
    completed_count: number;
    event_count: number;
    pending_count: number;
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
    'match_id, round_no, match_no, match_date, scheduled_time, court, pair_a_id, pair_b_id, status, final_result, score_line, result_type, started_at, ' +
    'event_id, stage, group_no, bracket_round, bracket_pos, next_match_id, next_slot, loser_next_match_id, loser_next_slot, source_a, source_b, sets(set_number, games_side_a, games_side_b, tiebreak_score)';

function sortMatches(matches: TournamentMatch[]): TournamentMatch[] {
    return matches
        .map(m => ({ ...m, sets: (m.sets || []).slice().sort((a, b) => a.set_number - b.set_number) }))
        .sort((a, b) => (a.match_no ?? 0) - (b.match_no ?? 0));
}

export async function listTournaments(teamId: string): Promise<TournamentListItem[]> {
    const { data, error } = await db
        .from('tournaments')
        .select('*, tournament_events(id), tournament_pairs(id, status), matches(match_id, status)')
        .eq('team_id', teamId)
        .order('event_date', { ascending: false });
    if (error) throw error;
    return (data || []).map((t: any) => ({
        ...t,
        event_count: t.tournament_events?.length ?? 0,
        pair_count: (t.tournament_pairs || []).filter((p: any) => p.status === 'confirmed').length,
        pending_count: (t.tournament_pairs || []).filter((p: any) => p.status === 'pending').length,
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
    const [{ data: events, error: eventsError }, { data: pairs, error: pairsError }, { data: matches, error: matchesError }] = await Promise.all([
        db.from('tournament_events').select('*').eq('tournament_id', id).order('position').order('id'),
        db.from('tournament_pairs').select('*').eq('tournament_id', id).order('seed').order('id'),
        db.from('matches').select(MATCH_COLUMNS).eq('tournament_id', id).eq('team_id', teamId),
    ]);
    if (eventsError) throw eventsError;
    if (pairsError) throw pairsError;
    if (matchesError) throw matchesError;
    return { tournament, events: events || [], pairs: pairs || [], matches: sortMatches(matches || []) };
}

export async function fetchPublicTournament(token: string): Promise<TournamentBundle | null> {
    const { data, error } = await db.rpc('get_public_tournament', { p_token: token });
    if (error) throw error;
    if (!data) return null;
    return {
        tournament: data.tournament,
        events: data.events || [],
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

/** Creates a round robin in one go: the tournament, one event, its pairs and every scheduled match. */
export async function createQuickTournament(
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
        const event = await createEvent(tournamentId, {
            position: 1, name: input.format === 'singles' ? tr('Singles') : tr('Doubles'), format: input.format, category: 'open', draw_type: 'round_robin',
            settings: {}, scoring: input.scoring, points_for_win: input.points_for_win, slot_minutes: input.slot_minutes, max_entries: null, fee: null, eligibility: null,
        });
        unwrap(await db.from('tournament_events').update({ drawn_at: new Date().toISOString() }).eq('id', event.id));
        const { data: pairRows, error: pairError } = await db
            .from('tournament_pairs')
            .insert(pairs.map(p => ({ ...p, tournament_id: tournamentId, event_id: event.id })))
            .select('*');
        if (pairError) throw pairError;
        const pairBySeed = new Map<number, TournamentPair>((pairRows as TournamentPair[]).map(p => [p.seed!, p]));

        if (games.length > 0) {
            const matchRows = games.map(g => ({
                team_id: teamId,
                tournament_id: tournamentId,
                event_id: event.id,
                stage: 'group',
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

export type TournamentPatch = Partial<Omit<Tournament, 'id' | 'team_id' | 'status' | 'created_at' | 'results_published_at'>>;

export async function updateTournament(id: number, patch: TournamentPatch): Promise<void> {
    // Moving the event moves its matches by the same number of days.
    const { data: before } = patch.event_date !== undefined
        ? await db.from('tournaments').select('event_date').eq('id', id).single()
        : { data: null };
    const { error } = await db
        .from('tournaments')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id);
    if (error) throw error;

    // Keep the matches' copies of the shared fields in step
    const matchPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) matchPatch.tournament_name = patch.name;
    if (patch.location !== undefined) matchPatch.location = patch.location;
    if (patch.surface !== undefined) matchPatch.surface = patch.surface;
    if (Object.keys(matchPatch).length > 0) {
        const { error: mErr } = await db.from('matches').update(matchPatch).eq('tournament_id', id);
        if (mErr) throw mErr;
    }
    if (patch.event_date !== undefined && before && before.event_date !== patch.event_date) {
        const { data: rows, error: rowsError } = await db.from('matches').select('match_id, match_date').eq('tournament_id', id).neq('status', 'completed');
        if (rowsError) throw rowsError;
        const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
        const shift = day(patch.event_date!) - day(before.event_date);
        const byDate = new Map<string, number[]>();
        (rows as { match_id: number; match_date: string }[]).forEach(r => byDate.set(r.match_date, [...(byDate.get(r.match_date) || []), r.match_id]));
        for (const [date, ids] of byDate) {
            unwrap(await db.from('matches').update({ match_date: new Date(day(date) + shift).toISOString().slice(0, 10) }).in('match_id', ids));
        }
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
    patch: { match_date?: string; scheduled_time?: string | null; court?: string | null; round_no?: number; match_no?: number }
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

// ---------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------
export async function createEvent(tournamentId: number, input: EventInput): Promise<TournamentEvent> {
    return unwrap(await db.from<TournamentEvent>('tournament_events').insert({ ...input, tournament_id: tournamentId }).select('*').single());
}

export async function updateEvent(id: number, patch: Partial<EventInput>): Promise<void> {
    unwrap(await db.from('tournament_events').update(patch).eq('id', id));
}

export async function deleteEvent(teamId: string, id: number, hadResults: boolean): Promise<void> {
    unwrap(await db.from('tournament_events').delete().eq('id', id));
    if (hadResults) await recomputeTeamRatingsSafe(teamId);
}

/** Creates a tournament with its events; entries, draws and the schedule come later. */
export async function createTournament(teamId: string, input: Omit<NewTournamentInput, 'format' | 'scoring' | 'slot_minutes' | 'points_for_win'> & TournamentPatch, events: EventInput[]): Promise<number> {
    const { data: { user } } = await db.auth.getUser();
    const first = events[0];
    const created = unwrap(
        await db
            .from<{ id: number }>('tournaments')
            .insert({
                ...input, team_id: teamId, created_by: user?.id ?? null,
                format: first.format, scoring: first.scoring, slot_minutes: first.slot_minutes, points_for_win: first.points_for_win,
            })
            .select('id')
            .single()
    );
    try {
        for (const e of events) await createEvent(created.id, e);
    } catch (err) {
        await db.from('tournaments').delete().eq('id', created.id);
        throw err;
    }
    return created.id;
}

// ---------------------------------------------------------------------
// Registration and entries (server/src/tournaments.ts)
// ---------------------------------------------------------------------
export interface PersonInput {
    id?: number | null;
    name?: string;
}

export interface RegisterInput {
    event_id: number;
    player1: PersonInput;
    player2?: PersonInput | null;
    email?: string;
    phone?: string;
    note?: string;
    /** Hidden field, stays empty for people */
    website?: string;
}

export interface RegisterResult {
    pair_id: number;
    status: EntryStatus;
    manage_token: string;
}

export interface EntryContact {
    pair_id: number;
    email: string | null;
    phone: string | null;
    note: string | null;
    manage_token: string;
    created_at: string;
}

export interface PublicEntry {
    status: EntryStatus;
    paid: boolean;
    player1_name: string;
    player2_name: string | null;
    needs_partner: boolean;
    waitlist_position: number | null;
    in_draw: boolean;
    event_name: string;
    fee: string | null;
    registration_info: string | null;
    tournament: { name: string; event_date: string; location: string | null; public_token: string | null };
}

export const registerPublic = async (token: string, input: RegisterInput) =>
    unwrap(await api.post<RegisterResult>(`/api/public/tournaments/${encodeURIComponent(token)}/register`, input));
export const registerSelf = async (tournamentId: number, input: RegisterInput) =>
    unwrap(await api.post<RegisterResult>(`/api/tournaments/${tournamentId}/register`, input));
export const fetchPublicEntry = async (manageToken: string) => unwrap(await api.get<PublicEntry>(`/api/public/entries/${encodeURIComponent(manageToken)}`));
export const withdrawPublicEntry = async (manageToken: string) => unwrap(await api.post(`/api/public/entries/${encodeURIComponent(manageToken)}/withdraw`));

export interface MyEntry {
    pair_id: number;
    event_id: number | null;
    status: EntryStatus;
    /** Only for entries this account registered itself */
    manage_token: string | null;
}
export const fetchMyEntries = async (tournamentId: number) => unwrap(await api.get<MyEntry[]>(`/api/tournaments/${tournamentId}/my-entries`));
export const fetchContacts = async (tournamentId: number) => unwrap(await api.get<EntryContact[]>(`/api/tournaments/${tournamentId}/contacts`));
export const addEntry = async (tournamentId: number, input: RegisterInput) =>
    unwrap(await api.post<{ pair_id: number; status: EntryStatus }>(`/api/tournaments/${tournamentId}/entries`, input));

export interface EntryPatch {
    status?: EntryStatus;
    paid?: boolean;
    checked_in?: boolean;
    email?: string | null;
    phone?: string | null;
    note?: string | null;
}
export async function patchEntry(teamId: string, tournamentId: number, pairId: number, patch: EntryPatch) {
    const r = unwrap(await api.patch<{ promoted: number[]; walkovers: number }>(`/api/tournaments/${tournamentId}/entries/${pairId}`, patch));
    if (r.walkovers) {
        await syncQualifiers(teamId, tournamentId);
        await recomputeTeamRatingsSafe(teamId);
    }
    return r;
}
export const mergeEntries = async (tournamentId: number, pairId: number, otherId: number) =>
    unwrap(await api.post(`/api/tournaments/${tournamentId}/entries/${pairId}/merge`, { other_id: otherId }));

// ---------------------------------------------------------------------
// Draw and schedule
// ---------------------------------------------------------------------
export const saveDraw = async (tournamentId: number, eventId: number, draw: Draw) =>
    unwrap(await api.put(`/api/tournaments/${tournamentId}/events/${eventId}/draw`, draw));
export const removeDraw = async (tournamentId: number, eventId: number) => unwrap(await api.delete(`/api/tournaments/${tournamentId}/events/${eventId}/draw`));

export async function saveSchedule(tournamentId: number, items: (Omit<PlannedMatch, 'court'> & { court: string | null })[]) {
    unwrap(
        await api.put(`/api/tournaments/${tournamentId}/schedule`, {
            items: items.map(i => ({ match_id: i.id, match_date: i.date, scheduled_time: i.time || null, court: i.court || null })),
        })
    );
}

/**
 * Sends group winners and runners-up to their bracket places once a group is
 * finished (and takes them out again if a group result was removed).
 */
async function syncQualifiers(teamId: string, tournamentId: number): Promise<void> {
    const bundle = await fetchTournament(teamId, tournamentId);
    for (const ev of bundle.events) {
        if (ev.draw_type !== 'groups_knockout') continue;
        const slots = pendingQualifiers(ev, bundle.pairs, bundle.matches);
        if (slots.length) unwrap(await api.put(`/api/tournaments/${tournamentId}/events/${ev.id}/slots`, { slots }));
    }
}

/** Puts the qualifiers into the bracket again (button, after an earlier attempt was blocked). */
export const refreshQualifiers = syncQualifiers;

// ---------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------
export type ResultType = 'normal' | 'walkover' | 'retired';

/**
 * Saves (or overwrites) the result of a tournament match, moves people on and
 * updates Elo. Returns a warning when the result was saved but the bracket
 * could not follow (a knockout match was already played).
 */
export async function recordResult(
    teamId: string,
    tournamentId: number,
    matchId: number,
    sets: ScoreSet[],
    winner: 'A' | 'B',
    resultType: ResultType = 'normal'
): Promise<string | null> {
    unwrap(await api.put(`/api/tournaments/${tournamentId}/matches/${matchId}/result`, { sets, winner, result_type: resultType }));
    return afterResult(teamId, tournamentId);
}

/** Removes a result so the match is back on the schedule. */
export async function clearResult(teamId: string, tournamentId: number, matchId: number): Promise<string | null> {
    unwrap(await api.delete(`/api/tournaments/${tournamentId}/matches/${matchId}/result`));
    return afterResult(teamId, tournamentId);
}

async function afterResult(teamId: string, tournamentId: number): Promise<string | null> {
    let warning: string | null = null;
    try {
        await syncQualifiers(teamId, tournamentId);
    } catch (err) {
        warning = tr('The result is saved, but the bracket did not change: {message}', { message: (err as Error).message });
    }
    await recomputeTeamRatingsSafe(teamId);
    return warning;
}

/** Sends a match to a court, or back to the queue (court = null). */
export const callMatch = async (tournamentId: number, matchId: number, court: string | null) =>
    unwrap(await api.post(`/api/tournaments/${tournamentId}/matches/${matchId}/call`, { court }));

export const publishResults = async (tournamentId: number, results: { event_id: number; places: EventPlace[] }[] | null) =>
    unwrap(await api.post(`/api/tournaments/${tournamentId}/publish`, { results }));
