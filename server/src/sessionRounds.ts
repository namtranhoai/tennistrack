/**
 * The rounds of a club session: who plays whom on which court. Stored in
 * session_rounds; the pairs come from pairing.ts. Results are ordinary matches:
 * a finished match on the session's date with the same sides counts as the result.
 */
import type { PoolClient } from 'pg';
import { ApiError } from './query.js';
import { computeStandings, normalizeRules, winnerOf, type RatingEvent } from './elo.js';
import { localParts } from './notifyData.js';
import { makeRound, type Game } from './pairing.js';

type Db = Pick<PoolClient, 'query'>;

interface RoundRow {
    session_id: number;
    round_no: number;
    courts: number;
    format: 'singles' | 'doubles';
    mode: 'balanced' | 'random';
    games: Game[];
    resting: number[];
}

/** name is null when the player was deleted */
interface Person {
    player_id: number;
    name: string | null;
}

interface Result {
    match_id: number;
    winner: 'a' | 'b' | null;
    /** Side a first */
    score: string | null;
}

export interface RoundView extends Pick<RoundRow, 'round_no' | 'courts' | 'format' | 'mode'> {
    games: { court: number; a: Person[]; b: Person[]; result: Result | null }[];
    resting: Person[];
}

async function readRounds(db: Db, sessionIds: number[]): Promise<RoundRow[]> {
    const { rows } = await db.query<RoundRow>(
        `select session_id::float8 as session_id, round_no, courts, format, mode, games, resting
         from session_rounds where session_id = any($1::bigint[]) order by session_id, round_no`,
        [sessionIds]
    );
    return rows;
}

const sideKey = (ids: number[]) => [...ids].sort((x, y) => x - y).join('+');
const gameKey = (date: string, a: number[], b: number[]) => `${date} ${[sideKey(a), sideKey(b)].sort().join(' ')}`;

/** Finished matches of these dates, by who played; oldest first. */
async function readResults(db: Db, teamId: string, dates: string[]) {
    const { rows } = await db.query(
        `select m.match_id::float8 as match_id, to_char(m.match_date, 'YYYY-MM-DD') as match_date, m.final_result, m.score_line,
                (select coalesce(jsonb_agg(jsonb_build_object('player_id', p.player_id, 'side', p.side)), '[]') from match_players p where p.match_id = m.match_id) as match_players,
                (select coalesce(jsonb_agg(jsonb_build_object('games_side_a', s.games_side_a, 'games_side_b', s.games_side_b)), '[]') from sets s where s.match_id = m.match_id) as sets
         from matches m where m.team_id = $1 and m.match_date = any($2::date[]) and m.status = 'completed' and m.tournament_id is null
         order by m.match_id`,
        [teamId, dates]
    );
    const out = new Map<string, { match_id: number; sideA: string; winner: 'A' | 'B' | null; score: string | null }[]>();
    for (const m of rows) {
        const ids = (side: string) => m.match_players.filter((p: { side: string }) => p.side === side).map((p: { player_id: number | null }) => p.player_id ?? 0);
        const key = gameKey(m.match_date, ids('A'), ids('B'));
        out.set(key, [...(out.get(key) ?? []), { match_id: m.match_id, sideA: sideKey(ids('A')), winner: winnerOf(m), score: m.score_line }]);
    }
    return out;
}

const flipScore = (score: string) => score.replace(/(\d+)(\s*[-/:]\s*)(\d+)/g, '$3$2$1');

/** The rounds of each session, with names and results. */
export async function roundsOf(db: Db, teamId: string, sessions: { id: number; session_date: string }[]): Promise<Map<number, RoundView[]>> {
    const rounds = await readRounds(db, sessions.map(s => s.id));
    const out = new Map<number, RoundView[]>(sessions.map(s => [s.id, []]));
    if (!rounds.length) return out;
    const dates = new Map(sessions.map(s => [s.id, s.session_date]));
    const results = await readResults(db, teamId, [...new Set(rounds.map(r => dates.get(r.session_id)!))]);
    const { rows: players } = await db.query('select player_id::float8 as player_id, full_name from players where team_id = $1', [teamId]);
    const names = new Map<number, string>(players.map(p => [p.player_id, p.full_name]));
    const people = (ids: number[]): Person[] => ids.map(player_id => ({ player_id, name: names.get(player_id) ?? null }));
    for (const { session_id, games, resting, ...round } of rounds) {
        out.get(session_id)!.push({
            ...round,
            resting: people(resting),
            games: games.map(g => {
                // The same four can meet twice in one evening: the first match belongs to the first game
                const match = results.get(gameKey(dates.get(session_id)!, g.a, g.b))?.shift();
                const same = match?.sideA === sideKey(g.a);
                return {
                    court: g.court, a: people(g.a), b: people(g.b),
                    result: match ? {
                        match_id: match.match_id,
                        winner: match.winner && ((match.winner === 'A') === same ? 'a' : 'b'),
                        score: match.score && (same ? match.score : flipScore(match.score)),
                    } : null,
                };
            }),
        });
    }
    return out;
}

/** Today's rating of these players; the starting rating for who has not played yet. */
async function ratingsOf(db: Db, teamId: string, playerIds: number[]): Promise<Map<number, number>> {
    const { rows: settings } = await db.query('select rules from team_elo_settings where team_id = $1', [teamId]);
    const rules = normalizeRules(settings[0]?.rules);
    const { rows } = await db.query<RatingEvent>(
        `select player_id::float8 as player_id, match_id::float8 as match_id, seq::float8 as seq, kind, to_char(event_date, 'YYYY-MM-DD') as event_date, result, format,
                rating_before::float8 as rating_before, rating_after::float8 as rating_after, delta::float8 as delta, k_factor::float8 as k_factor
         from rating_history where team_id = $1 and player_id = any($2::bigint[])`,
        [teamId, playerIds]
    );
    const standings = computeStandings(rows, rules, localParts().date);
    return new Map(playerIds.map(id => [id, standings.get(id)?.rating ?? rules.initialRating]));
}

export interface RoundRequest {
    /** The round to make: the next one, or the last one again with `replace` */
    round_no: number;
    replace: boolean;
    courts: number;
    format: 'singles' | 'doubles';
    mode: 'balanced' | 'random';
}

export function readRoundRequest(body: unknown): RoundRequest {
    const b = (body ?? {}) as Record<string, unknown>;
    const { round_no, courts, format, mode } = b;
    if (typeof round_no !== 'number' || !Number.isInteger(round_no) || round_no < 1 || round_no > 100) throw new ApiError(400, 'Invalid round');
    if (typeof courts !== 'number' || !Number.isInteger(courts) || courts < 1 || courts > 20) throw new ApiError(400, 'The number of courts must be between 1 and 20');
    if (format !== 'singles' && format !== 'doubles') throw new ApiError(400, 'Invalid format');
    if (mode !== 'balanced' && mode !== 'random') throw new ApiError(400, 'Invalid mode');
    return { round_no, courts, format, mode, replace: b.replace === true };
}

const outdated = () => new ApiError(409, 'Someone else changed the pairs. Look at them again.', 'conflict');

/** Call with the session locked. */
export async function saveRound(db: Db, session: { id: number; team_id: string }, playerIds: number[], request: RoundRequest): Promise<void> {
    if (playerIds.length < 2) throw new ApiError(409, 'At least two players are needed', 'conflict');
    const { round_no, replace, courts, format, mode } = request;
    const rounds = await readRounds(db, [session.id]);
    const last = rounds.at(-1)?.round_no ?? 0;
    if (round_no !== (replace ? last : last + 1)) throw outdated();
    const { games, resting } = makeRound({
        players: await ratingsOf(db, session.team_id, playerIds),
        courts, format, mode,
        earlier: rounds.filter(r => r.round_no < round_no).map(r => r.games),
        avoid: rounds.find(r => r.round_no === round_no)?.games,
    });
    await db.query(
        `insert into session_rounds (session_id, round_no, courts, format, mode, games, resting) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (session_id, round_no) do update set courts = excluded.courts, format = excluded.format, mode = excluded.mode,
             games = excluded.games, resting = excluded.resting, created_at = now()`,
        [session.id, round_no, courts, format, mode, JSON.stringify(games), JSON.stringify(resting)]
    );
}

/** Only the last one, so the numbers stay without gaps. Call with the session locked. */
export async function deleteRound(db: Db, sessionId: number, roundNo: number): Promise<void> {
    const { rowCount } = await db.query(
        'delete from session_rounds where session_id = $1 and round_no = $2 and round_no = (select max(round_no) from session_rounds where session_id = $1)',
        [sessionId, roundNo]
    );
    if (!rowCount) throw outdated();
}

/**
 * Two people change places. One of them may be resting or not be in the round
 * at all; the other then rests. Call with the session locked.
 */
export async function swapPlayers(db: Db, sessionId: number, roundNo: number, x: number, y: number): Promise<void> {
    const round = (await readRounds(db, [sessionId])).find(r => r.round_no === roundNo);
    if (!round) throw outdated();
    const plays = (id: number) => round.games.some(g => g.a.includes(id) || g.b.includes(id));
    if (x === y || (!plays(x) && !plays(y))) throw new ApiError(400, 'Choose two players to swap');
    const swap = (ids: number[]) => ids.map(id => (id === x ? y : id === y ? x : id));
    const games = round.games.map(g => ({ ...g, a: swap(g.a), b: swap(g.b) }));
    const playing = new Set(games.flatMap(g => [...g.a, ...g.b]));
    const resting = [...new Set([...swap(round.resting), x, y])].filter(id => !playing.has(id));
    await db.query('update session_rounds set games = $3, resting = $4 where session_id = $1 and round_no = $2', [sessionId, roundNo, JSON.stringify(games), JSON.stringify(resting)]);
}
