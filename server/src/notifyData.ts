/**
 * Read helpers shared by notifications and summaries: matches seen from one
 * player's side, team standings, and dates in the club's time zone.
 */
import { pool } from './db.js';

/** Time zone for "tomorrow", "Monday 8:00" and dates in emails. */
export const TIME_ZONE = process.env.NOTIFY_TIMEZONE || 'Asia/Ho_Chi_Minh';

export interface MatchView {
    match_id: number;
    team_id: string;
    match_date: string;
    status: string;
    format: string;
    tournament_id: number | null;
    tournament_name: string | null;
    winner: 'A' | 'B' | null;
    /** sets as [a, b] games, side A first */
    sets: [number, number][];
    score_line: string | null;
    players: { player_id: number | null; name: string; side: 'A' | 'B'; user_id: string | null }[];
}

export interface PlayerResult {
    match_id: number;
    match_date: string;
    result: 'win' | 'loss';
    score: string;
    opponents: string[];
    partners: string[];
    tournament_name: string | null;
    tournament_id: number | null;
}

const MATCH_SQL = `
    select m.match_id, m.team_id, to_char(m.match_date, 'YYYY-MM-DD') as match_date, m.status, m.format, m.final_result,
           m.score_line, m.tournament_id, coalesce(t.name, m.tournament_name) as tournament_name,
           coalesce((select json_agg(json_build_array(coalesce(s.games_side_a, 0), coalesce(s.games_side_b, 0)) order by s.set_number)
                     from sets s where s.match_id = m.match_id), '[]') as sets,
           coalesce((select json_agg(json_build_object('player_id', mp.player_id, 'name', coalesce(p.full_name, mp.display_name),
                                                       'side', mp.side, 'user_id', p.user_id) order by mp.side, mp.match_player_id)
                     from match_players mp left join players p on p.player_id = mp.player_id
                     where mp.match_id = m.match_id), '[]') as players
    from matches m left join tournaments t on t.id = m.tournament_id`;

function toView(r: Record<string, any>): MatchView {
    const sets = (r.sets as [number, number][]) ?? [];
    let winner: 'A' | 'B' | null = r.final_result === 'win' ? 'A' : r.final_result === 'loss' ? 'B' : null;
    if (!winner) {
        let a = 0;
        let b = 0;
        for (const [ga, gb] of sets) {
            if (ga > gb) a++;
            else if (gb > ga) b++;
        }
        winner = a > b ? 'A' : b > a ? 'B' : null;
    }
    return {
        match_id: Number(r.match_id),
        team_id: r.team_id,
        match_date: r.match_date,
        status: r.status,
        format: r.format,
        tournament_id: r.tournament_id == null ? null : Number(r.tournament_id),
        tournament_name: r.tournament_name,
        winner,
        sets,
        score_line: r.score_line,
        players: r.players ?? [],
    };
}

export async function loadMatch(matchId: number): Promise<MatchView | null> {
    const { rows } = await pool.query(`${MATCH_SQL} where m.match_id = $1`, [matchId]);
    return rows[0] ? toView(rows[0]) : null;
}

/** Score as seen by `side`, e.g. "6-3 4-6 10-8". */
export function scoreFor(m: MatchView, side: 'A' | 'B'): string {
    if (m.sets.length) return m.sets.map(([a, b]) => (side === 'A' ? `${a}-${b}` : `${b}-${a}`)).join(' ');
    return m.score_line ?? '';
}

export function resultFor(m: MatchView, playerId: number): PlayerResult | null {
    const me = m.players.find(p => p.player_id === playerId);
    if (!me || !m.winner) return null;
    const other = me.side === 'A' ? 'B' : 'A';
    return {
        match_id: m.match_id,
        match_date: m.match_date,
        result: m.winner === me.side ? 'win' : 'loss',
        score: scoreFor(m, me.side),
        opponents: m.players.filter(p => p.side === other).map(p => p.name),
        partners: m.players.filter(p => p.side === me.side && p.player_id !== playerId).map(p => p.name),
        tournament_name: m.tournament_name,
        tournament_id: m.tournament_id,
    };
}

/** Completed matches of a player between two dates (inclusive), oldest first. */
export async function playerResults(teamId: string, playerId: number, from: string, to: string): Promise<PlayerResult[]> {
    const { rows } = await pool.query(
        `${MATCH_SQL}
         where m.team_id = $1 and m.status = 'completed' and m.match_date between $3::date and $4::date
           and exists (select 1 from match_players x where x.match_id = m.match_id and x.player_id = $2)
         order by m.match_date, m.match_id`,
        [teamId, playerId, from, to]
    );
    return rows.map(toView).map(m => resultFor(m, playerId)).filter((r): r is PlayerResult => r !== null);
}

export interface Standing {
    player_id: number;
    name: string;
    user_id: string | null;
    rating: number;
    rank: number;
}

/**
 * Team standings from the stored rating history: the latest rating of every
 * player with at least one rated match, best first (ties: more wins, then id),
 * like the Rankings page.
 */
export async function teamStandings(teamId: string): Promise<Standing[]> {
    const { rows } = await pool.query(
        `with last as (
             select distinct on (player_id) player_id, rating_after from rating_history
             where team_id = $1 order by player_id, seq desc
         ), w as (
             select player_id, count(*) filter (where result = 'win') as wins, count(*) as played
             from rating_history where team_id = $1 and kind = 'match' group by player_id
         )
         select l.player_id, p.full_name as name, p.user_id, l.rating_after::float8 as rating,
                row_number() over (order by l.rating_after desc, w.wins desc, l.player_id)::int as rank
         from last l join w on w.player_id = l.player_id join players p on p.player_id = l.player_id
         where w.played > 0
         order by rank`,
        [teamId]
    );
    return rows.map(r => ({ ...r, player_id: Number(r.player_id) }));
}

/** Players linked to an account that is an approved, active member of the player's team. */
export async function linkedUsers(playerIds: number[]): Promise<Map<number, string>> {
    const out = new Map<number, string>();
    if (!playerIds.length) return out;
    const { rows } = await pool.query(
        `select p.player_id, p.user_id from players p
         join team_members tm on tm.team_id = p.team_id and tm.user_id = p.user_id
              and tm.status = 'approved' and coalesce(tm.is_active, true)
         where p.player_id = any($1::bigint[]) and p.user_id is not null`,
        [playerIds]
    );
    for (const r of rows) out.set(Number(r.player_id), r.user_id);
    return out;
}

// ---------------------------------------------------------------------
// Dates in TIME_ZONE
// ---------------------------------------------------------------------
export function localParts(now: Date = new Date(), tz = TIME_ZONE) {
    const f = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
    });
    const parts = Object.fromEntries(f.formatToParts(now).map(p => [p.type, p.value]));
    const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1; // 1 = Monday
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday };
}

export function addDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

export function isoWeekKey(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** "Sat 12 Dec" */
export function shortDate(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
