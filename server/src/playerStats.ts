/**
 * Player statistics, computed on the server from completed matches.
 *
 * Reusable by any feature that needs "how is this player doing": the player
 * profile pages (server/src/players.ts), weekly summaries, notifications...
 *
 *   loadPlayerMatches(teamId, playerId, { from?, to? })  completed matches, seen from the player's side
 *   summarizePlayerMatches(matches)                      record, form, streaks, opponents, partners
 *   loadPlayerRating(teamId, playerId)                   current / peak Elo, rank, history
 *   loadPlayerProfile(teamId, playerId)                  everything above, for the profile page
 *
 * No access checks here: callers check that the user may see the team first.
 */
import { pool } from './db.js';

export interface MatchPerson {
    player_id: number | null;
    name: string;
    avatar_url: string | null;
}

/** One completed match from one player's point of view. */
export interface PlayerMatch {
    match_id: number;
    /** YYYY-MM-DD */
    date: string;
    completed_at: string | null;
    format: 'singles' | 'doubles';
    surface: string | null;
    result: 'win' | 'loss';
    /** Score from this player's side, e.g. "6-4 3-6 10-8" */
    score: string | null;
    /** Sets and games from this player's side (null when no set scores were entered) */
    sets_won: number | null;
    sets_lost: number | null;
    games_won: number | null;
    games_lost: number | null;
    opponents: MatchPerson[];
    partners: MatchPerson[];
    tournament: { id: number; name: string } | null;
}

export interface Record3 {
    played: number;
    wins: number;
    losses: number;
    /** 0-100, rounded */
    winRate: number;
}

export interface PersonRecord extends Record3 {
    /** player_id, or "name:<lowercased name>" for people who are not team players */
    key: string;
    player_id: number | null;
    name: string;
    avatar_url: string | null;
    lastPlayed: string;
}

export interface PlayerSummary extends Record3 {
    singles: Record3;
    doubles: Record3;
    /** Results of the last 5 matches, newest first */
    form: ('W' | 'L')[];
    currentStreak: { result: 'win' | 'loss'; count: number } | null;
    longestWinStreak: number;
    setsWon: number;
    setsLost: number;
    gamesWon: number;
    gamesLost: number;
    firstMatch: string | null;
    lastMatch: string | null;
    /** Most played first */
    opponents: PersonRecord[];
    partners: PersonRecord[];
}

export interface RatingPoint {
    date: string;
    rating: number;
    match_id: number | null;
}

export interface PlayerRating {
    current: number;
    peak: number;
    /** Change over the last 30 days of rating events */
    change30d: number;
    /** 1 = best. Among team players who have a rating. */
    rank: number;
    rankedPlayers: number;
    history: RatingPoint[];
}

export interface PlayerTournament extends Record3 {
    id: number;
    name: string;
    date: string;
}

export interface PlayerProfile {
    player: {
        player_id: number;
        full_name: string;
        avatar_url: string | null;
        level: string | null;
        gender: string | null;
        dominant_hand: string | null;
        backhand_type: string | null;
        team_id: string;
        team_name: string | null;
    };
    summary: PlayerSummary;
    rating: PlayerRating | null;
    tournaments: PlayerTournament[];
    /** Every completed match, newest first */
    matches: PlayerMatch[];
}

// ---------------------------------------------------------------------------
// Pure helpers

const rate = (wins: number, played: number) => (played ? Math.round((wins / played) * 100) : 0);
const rec = (wins: number, losses: number): Record3 => ({ played: wins + losses, wins, losses, winRate: rate(wins, wins + losses) });

interface RawPerson {
    player_id: number | null;
    name: string;
    avatar_url: string | null;
    side: string;
}

interface RawMatch {
    match_id: number;
    match_date: string;
    completed_at: string | null;
    format: string | null;
    surface: string | null;
    final_result: string | null;
    score_line: string | null;
    tournament_id: number | null;
    tournament_title: string | null;
    people: RawPerson[] | null;
    sets: { a: number | null; b: number | null; tb: string | null }[] | null;
}

/** Winner side: final_result is from side A's view; without it, count sets. */
function winnerSide(m: RawMatch): 'A' | 'B' | null {
    if (m.final_result === 'win') return 'A';
    if (m.final_result === 'loss') return 'B';
    let a = 0;
    let b = 0;
    for (const s of m.sets ?? []) {
        if ((s.a ?? 0) > (s.b ?? 0)) a++;
        else if ((s.b ?? 0) > (s.a ?? 0)) b++;
    }
    return a > b ? 'A' : b > a ? 'B' : null;
}

/** "6-4 3-6" written from side A's view, turned around for side B. */
export function flipScoreLine(line: string): string {
    return line.replace(/(\d+)\s*-\s*(\d+)/g, (_, x, y) => `${y}-${x}`);
}

/** Turns a match row into the player's view. Null when the player is not in it or there is no winner. */
export function orientMatch(m: RawMatch, playerId: number): PlayerMatch | null {
    const people = m.people ?? [];
    const me = people.find(p => p.player_id != null && Number(p.player_id) === playerId);
    if (!me) return null;
    const winner = winnerSide(m);
    if (!winner) return null;
    const side = me.side === 'B' ? 'B' : 'A';
    const person = (p: RawPerson): MatchPerson =>
        ({ player_id: p.player_id == null ? null : Number(p.player_id), name: p.name, avatar_url: p.avatar_url });
    const sets = (m.sets ?? []).filter(s => s.a != null && s.b != null);
    let score: string | null = null;
    let setsWon: number | null = null, setsLost: number | null = null, gamesWon: number | null = null, gamesLost: number | null = null;
    if (sets.length) {
        setsWon = 0; setsLost = 0; gamesWon = 0; gamesLost = 0;
        const parts: string[] = [];
        for (const s of sets) {
            const mine = side === 'A' ? s.a! : s.b!;
            const theirs = side === 'A' ? s.b! : s.a!;
            gamesWon += mine; gamesLost += theirs;
            if (mine > theirs) setsWon++;
            else if (theirs > mine) setsLost++;
            parts.push(`${mine}-${theirs}${s.tb ? `(${s.tb})` : ''}`);
        }
        score = parts.join(' ');
    } else if (m.score_line) {
        score = side === 'A' ? m.score_line : flipScoreLine(m.score_line);
    }
    const others = people.filter(p => p !== me);
    const format: 'singles' | 'doubles' =
        m.format === 'doubles' || people.filter(p => p.side === me.side).length > 1 ? 'doubles' : 'singles';
    return {
        match_id: Number(m.match_id),
        date: m.match_date,
        completed_at: m.completed_at,
        format,
        surface: m.surface,
        result: winner === side ? 'win' : 'loss',
        score,
        sets_won: setsWon,
        sets_lost: setsLost,
        games_won: gamesWon,
        games_lost: gamesLost,
        opponents: others.filter(p => p.side !== me.side).map(person),
        partners: others.filter(p => p.side === me.side).map(person),
        tournament: m.tournament_id ? { id: Number(m.tournament_id), name: m.tournament_title ?? 'Tournament' } : null,
    };
}

const personKey = (p: MatchPerson) => (p.player_id != null ? String(p.player_id) : `name:${p.name.trim().toLowerCase()}`);

function tally(matches: PlayerMatch[], pick: (m: PlayerMatch) => MatchPerson[]): PersonRecord[] {
    const map = new Map<string, PersonRecord>();
    // matches are newest first, so the first time we meet someone is the last time we played them
    for (const m of matches) {
        for (const p of pick(m)) {
            if (!p.name?.trim() && p.player_id == null) continue;
            const key = personKey(p);
            let r = map.get(key);
            if (!r) {
                r = { key, player_id: p.player_id, name: p.name, avatar_url: p.avatar_url, played: 0, wins: 0, losses: 0, winRate: 0, lastPlayed: m.date };
                map.set(key, r);
            }
            r.played++;
            if (m.result === 'win') r.wins++;
            else r.losses++;
        }
    }
    return [...map.values()]
        .map(r => ({ ...r, winRate: rate(r.wins, r.played) }))
        .sort((a, b) => b.played - a.played || b.lastPlayed.localeCompare(a.lastPlayed) || a.name.localeCompare(b.name));
}

/** Matches must be newest first (as loadPlayerMatches returns them). */
export function summarizePlayerMatches(matches: PlayerMatch[]): PlayerSummary {
    const wins = matches.filter(m => m.result === 'win').length;
    const by = (f: 'singles' | 'doubles') => {
        const list = matches.filter(m => m.format === f);
        const w = list.filter(m => m.result === 'win').length;
        return rec(w, list.length - w);
    };
    let currentStreak: PlayerSummary['currentStreak'] = null;
    if (matches.length) {
        const first = matches[0].result;
        let n = 0;
        while (n < matches.length && matches[n].result === first) n++;
        currentStreak = { result: first, count: n };
    }
    let longest = 0;
    let run = 0;
    for (let i = matches.length - 1; i >= 0; i--) {
        run = matches[i].result === 'win' ? run + 1 : 0;
        longest = Math.max(longest, run);
    }
    const sum = (f: (m: PlayerMatch) => number | null) => matches.reduce((s, m) => s + (f(m) ?? 0), 0);
    return {
        ...rec(wins, matches.length - wins),
        singles: by('singles'),
        doubles: by('doubles'),
        form: matches.slice(0, 5).map(m => (m.result === 'win' ? 'W' : 'L')),
        currentStreak,
        longestWinStreak: longest,
        setsWon: sum(m => m.sets_won),
        setsLost: sum(m => m.sets_lost),
        gamesWon: sum(m => m.games_won),
        gamesLost: sum(m => m.games_lost),
        firstMatch: matches.length ? matches[matches.length - 1].date : null,
        lastMatch: matches.length ? matches[0].date : null,
        opponents: tally(matches, m => m.opponents),
        partners: tally(matches, m => m.partners),
    };
}

export function summarizeTournaments(matches: PlayerMatch[]): PlayerTournament[] {
    const map = new Map<number, { id: number; name: string; date: string; wins: number; losses: number }>();
    for (const m of matches) {
        if (!m.tournament) continue;
        let t = map.get(m.tournament.id);
        if (!t) {
            t = { id: m.tournament.id, name: m.tournament.name, date: m.date, wins: 0, losses: 0 };
            map.set(t.id, t);
        }
        if (m.result === 'win') t.wins++;
        else t.losses++;
    }
    return [...map.values()]
        .map(t => ({ id: t.id, name: t.name, date: t.date, ...rec(t.wins, t.losses) }))
        .sort((a, b) => b.date.localeCompare(a.date));
}

// ---------------------------------------------------------------------------
// Loaders

/**
 * Completed matches of a player in a team, newest first, from the player's side.
 * from / to are YYYY-MM-DD match dates (from inclusive, to exclusive).
 */
export async function loadPlayerMatches(
    teamId: string,
    playerIdIn: number | string,
    opts: { from?: string; to?: string } = {}
): Promise<PlayerMatch[]> {
    const playerId = Number(playerIdIn);
    const params: unknown[] = [teamId, playerId];
    let range = '';
    if (opts.from) { params.push(opts.from); range += ` and m.match_date >= $${params.length}::date`; }
    if (opts.to) { params.push(opts.to); range += ` and m.match_date < $${params.length}::date`; }
    const { rows } = await pool.query<RawMatch>(
        `select m.match_id, to_char(m.match_date, 'YYYY-MM-DD') as match_date, m.completed_at, m.format, m.surface,
                m.final_result, m.score_line, m.tournament_id,
                coalesce(t.name, m.tournament_name) as tournament_title,
                (select json_agg(json_build_object(
                        'player_id', mp.player_id, 'name', coalesce(p.full_name, mp.display_name),
                        'avatar_url', p.avatar_url, 'side', mp.side) order by mp.side, mp.match_player_id)
                   from match_players mp left join players p on p.player_id = mp.player_id
                  where mp.match_id = m.match_id) as people,
                (select json_agg(json_build_object('a', s.games_side_a, 'b', s.games_side_b, 'tb', s.tiebreak_score)
                        order by s.set_number)
                   from sets s where s.match_id = m.match_id) as sets
           from matches m
           left join tournaments t on t.id = m.tournament_id
          where m.team_id = $1::uuid and m.status = 'completed' and m.result_type <> 'walkover'
            and exists (select 1 from match_players x where x.match_id = m.match_id and x.player_id = $2)
            ${range}
          order by m.match_date desc, m.completed_at desc nulls last, m.match_id desc`,
        params
    );
    return rows.map(r => orientMatch(r, playerId)).filter((m): m is PlayerMatch => m !== null);
}

/** Elo from the team's stored rating history (see src/lib/elo.ts). Null when the player has no rating yet. */
export async function loadPlayerRating(teamId: string, playerIdIn: number | string): Promise<PlayerRating | null> {
    const playerId = Number(playerIdIn);
    const { rows } = await pool.query<{ date: string; rating: string; match_id: string | null }>(
        `select to_char(event_date, 'YYYY-MM-DD') as date, rating_after as rating, match_id
           from rating_history where team_id = $1::uuid and player_id = $2 order by seq`,
        [teamId, playerId]
    );
    if (!rows.length) return null;
    const history = rows.map(r => ({ date: r.date, rating: Number(r.rating), match_id: r.match_id == null ? null : Number(r.match_id) }));
    const current = history[history.length - 1].rating;
    const { rows: ranks } = await pool.query<{ player_id: string; rating: string }>(
        `select distinct on (h.player_id) h.player_id, h.rating_after as rating
           from rating_history h join players p on p.player_id = h.player_id and p.team_id = h.team_id
          where h.team_id = $1::uuid
          order by h.player_id, h.seq desc`,
        [teamId]
    );
    const sorted = ranks.map(r => ({ id: Number(r.player_id), rating: Number(r.rating) })).sort((a, b) => b.rating - a.rating);
    const rank = sorted.findIndex(r => r.id === playerId) + 1;
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const before = [...history].reverse().find(h => h.date < since);
    const base = before ? before.rating : history[0].rating;
    const round = (n: number) => Math.round(n * 10) / 10;
    return {
        current: round(current),
        peak: round(Math.max(...history.map(h => h.rating))),
        change30d: round(current - base),
        rank: rank || sorted.length + 1,
        rankedPlayers: sorted.length,
        history,
    };
}

/** Everything for the profile page. Null when the player is not in the team. */
export async function loadPlayerProfile(teamId: string, playerIdIn: number | string): Promise<PlayerProfile | null> {
    const playerId = Number(playerIdIn);
    const { rows } = await pool.query(
        `select p.player_id, p.full_name, p.avatar_url, p.level, p.gender, p.dominant_hand, p.backhand_type,
                p.team_id, t.name as team_name
           from players p left join teams t on t.id = p.team_id
          where p.player_id = $1 and p.team_id = $2::uuid`,
        [playerId, teamId]
    );
    if (!rows[0]) return null;
    const [matches, rating] = await Promise.all([loadPlayerMatches(teamId, playerId), loadPlayerRating(teamId, playerId)]);
    return {
        player: { ...rows[0], player_id: Number(rows[0].player_id) },
        summary: summarizePlayerMatches(matches),
        rating,
        tournaments: summarizeTournaments(matches),
        matches,
    };
}
