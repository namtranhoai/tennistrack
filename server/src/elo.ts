/**
 * Team Elo engine.
 *
 * Pure functions only: the full rating history of a team is rebuilt from its
 * completed matches in chronological order, so the result is deterministic and
 * any edit / delete of an old match is reflected everywhere.
 */

export interface EloRules {
    /** Rating every player starts with */
    initialRating: number;
    /** Rating used for opponents that are not team players (free-text names) */
    guestRating: number;
    /** K factor by number of rated matches played: [new, intermediate, established] */
    kFactors: [number, number, number];
    /** Match-count thresholds: < t0 → kFactors[0], < t1 → kFactors[1], else kFactors[2] */
    kThresholds: [number, number];
    /** From this rating up, gains are multiplied by highEloGainFactor */
    highEloThreshold: number;
    highEloGainFactor: number;
    /** Loser only loses this share of the normal Elo loss (0.4 = 40%) */
    loserLossFactor: number;
    /** Multiplier applied to every doubles change (pair average is used for expectation) */
    doublesFactor: number;
    /** Extra multiplier when a doubles pair plays together for the first time */
    newPairBonus: number;
    /** Inactivity decay */
    decayEnabled: boolean;
    decayAfterDays: number;
    decayPercentPerWeek: number;
    /** Ratings never go below this */
    ratingFloor: number;
    /** Tiers: share of ranked players (percent, cumulative) */
    goldTopPercent: number;
    silverTopPercent: number;
}

export const DEFAULT_ELO_RULES: EloRules = {
    initialRating: 1000,
    guestRating: 1000,
    kFactors: [32, 20, 12],
    kThresholds: [10, 30],
    highEloThreshold: 1300,
    highEloGainFactor: 0.75,
    loserLossFactor: 0.4,
    doublesFactor: 0.65,
    newPairBonus: 1.15,
    decayEnabled: true,
    decayAfterDays: 21,
    decayPercentPerWeek: 0.5,
    ratingFloor: 900,
    goldTopPercent: 20,
    silverTopPercent: 60,
};

/** Merge partial / untrusted JSON from the database with the defaults. */
export function normalizeRules(raw: unknown): EloRules {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof EloRules, unknown>>;
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const pair = (v: unknown, d: [number, number]): [number, number] =>
        Array.isArray(v) && v.length === 2 ? [num(v[0], d[0]), num(v[1], d[1])] : d;
    const triple = (v: unknown, d: [number, number, number]): [number, number, number] =>
        Array.isArray(v) && v.length === 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : d;
    const d = DEFAULT_ELO_RULES;
    return {
        initialRating: num(r.initialRating, d.initialRating),
        guestRating: num(r.guestRating, d.guestRating),
        kFactors: triple(r.kFactors, d.kFactors),
        kThresholds: pair(r.kThresholds, d.kThresholds),
        highEloThreshold: num(r.highEloThreshold, d.highEloThreshold),
        highEloGainFactor: num(r.highEloGainFactor, d.highEloGainFactor),
        loserLossFactor: num(r.loserLossFactor, d.loserLossFactor),
        doublesFactor: num(r.doublesFactor, d.doublesFactor),
        newPairBonus: num(r.newPairBonus, d.newPairBonus),
        decayEnabled: typeof r.decayEnabled === 'boolean' ? r.decayEnabled : d.decayEnabled,
        decayAfterDays: num(r.decayAfterDays, d.decayAfterDays),
        decayPercentPerWeek: num(r.decayPercentPerWeek, d.decayPercentPerWeek),
        ratingFloor: num(r.ratingFloor, d.ratingFloor),
        goldTopPercent: num(r.goldTopPercent, d.goldTopPercent),
        silverTopPercent: num(r.silverTopPercent, d.silverTopPercent),
    };
}

// ---------------------------------------------------------------------------
// Inputs / outputs
// ---------------------------------------------------------------------------

export interface EloMatchInput {
    match_id: number;
    /** YYYY-MM-DD */
    match_date: string;
    /** Secondary ordering for matches on the same day */
    order_key?: string | null;
    format: 'singles' | 'doubles';
    winner: 'A' | 'B';
    /** player_id null = guest (not a team player) */
    sideA: (number | null)[];
    sideB: (number | null)[];
}

export interface RatingEvent {
    player_id: number;
    match_id: number | null;
    seq: number;
    kind: 'match' | 'decay';
    event_date: string;
    result: 'win' | 'loss' | null;
    format: 'singles' | 'doubles' | null;
    rating_before: number;
    rating_after: number;
    delta: number;
    k_factor: number | null;
}

interface PlayerState {
    rating: number;
    matches: number;
    lastDate: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function expectedScore(ratingA: number, ratingB: number): number {
    return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

export function kFactorFor(matchesPlayed: number, rules: EloRules): number {
    if (matchesPlayed < rules.kThresholds[0]) return rules.kFactors[0];
    if (matchesPlayed < rules.kThresholds[1]) return rules.kFactors[1];
    return rules.kFactors[2];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function daysBetween(from: string, to: string): number {
    const a = Date.parse(from.slice(0, 10) + 'T00:00:00Z');
    const b = Date.parse(to.slice(0, 10) + 'T00:00:00Z');
    return Math.round((b - a) / DAY_MS);
}

export function toISODate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function addDays(date: string, days: number): string {
    const t = Date.parse(date.slice(0, 10) + 'T00:00:00Z') + days * DAY_MS;
    return new Date(t).toISOString().slice(0, 10);
}

/**
 * Rating after inactivity decay. Decay starts once a player has been inactive
 * longer than decayAfterDays, then removes decayPercentPerWeek per started week,
 * never dropping below the floor (and never touching ratings already below it).
 */
export function applyDecay(rating: number, lastDate: string | null, asOf: string, rules: EloRules): number {
    if (!rules.decayEnabled || !lastDate || rating <= rules.ratingFloor) return rating;
    const idle = daysBetween(lastDate, asOf);
    if (idle <= rules.decayAfterDays) return rating;
    const weeks = Math.ceil((idle - rules.decayAfterDays) / 7);
    const decayed = rating * Math.pow(1 - rules.decayPercentPerWeek / 100, weeks);
    return Math.max(rules.ratingFloor, round2(decayed));
}

function sortMatches(matches: EloMatchInput[]): EloMatchInput[] {
    return [...matches].sort((a, b) => {
        if (a.match_date !== b.match_date) return a.match_date < b.match_date ? -1 : 1;
        const ak = a.order_key || '';
        const bk = b.order_key || '';
        if (ak !== bk) return ak < bk ? -1 : 1;
        return a.match_id - b.match_id;
    });
}

const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/**
 * Rebuild the whole rating history of a team.
 */
export function computeRatingHistory(matches: EloMatchInput[], rules: EloRules): RatingEvent[] {
    const states = new Map<number, PlayerState>();
    const pairsSeen = new Set<string>();
    const events: RatingEvent[] = [];
    let seq = 0;

    const stateOf = (id: number): PlayerState => {
        let s = states.get(id);
        if (!s) {
            s = { rating: rules.initialRating, matches: 0, lastDate: null };
            states.set(id, s);
        }
        return s;
    };

    for (const m of sortMatches(matches)) {
        const date = m.match_date.slice(0, 10);
        const rated = [...m.sideA, ...m.sideB].filter((id): id is number => id != null);
        // Same player twice in one match is a data error: skip the match.
        if (new Set(rated).size !== rated.length) continue;
        if (rated.length === 0) continue;

        // 1. Inactivity decay up to this match
        for (const id of rated) {
            const s = stateOf(id);
            const decayed = applyDecay(s.rating, s.lastDate, date, rules);
            if (decayed < s.rating) {
                events.push({
                    player_id: id, match_id: null, seq: seq++, kind: 'decay', event_date: date,
                    result: null, format: null,
                    rating_before: s.rating, rating_after: decayed, delta: round2(decayed - s.rating), k_factor: null,
                });
                s.rating = decayed;
            }
        }

        // 2. Side strength (pair average in doubles)
        const sideRating = (side: (number | null)[]) => {
            const rs = side.map(id => (id == null ? rules.guestRating : stateOf(id).rating));
            return rs.reduce((a, b) => a + b, 0) / Math.max(1, rs.length);
        };
        const rA = sideRating(m.sideA);
        const rB = sideRating(m.sideB);
        const eA = expectedScore(rA, rB);

        const isDoubles = m.format === 'doubles';
        const pairBonus = (side: (number | null)[]) => {
            if (!isDoubles || side.length !== 2 || side[0] == null || side[1] == null) return 1;
            return pairsSeen.has(pairKey(side[0], side[1])) ? 1 : rules.newPairBonus;
        };

        const sides: { ids: (number | null)[]; won: boolean; expected: number }[] = [
            { ids: m.sideA, won: m.winner === 'A', expected: eA },
            { ids: m.sideB, won: m.winner === 'B', expected: 1 - eA },
        ];

        // Compute every delta from pre-match ratings before applying any of them
        const changes: { id: number; k: number; delta: number; won: boolean }[] = [];
        for (const side of sides) {
            const bonus = pairBonus(side.ids);
            for (const id of side.ids) {
                if (id == null) continue;
                const s = stateOf(id);
                const k = kFactorFor(s.matches, rules);
                let delta: number;
                if (side.won) {
                    delta = k * (1 - side.expected);
                    if (s.rating >= rules.highEloThreshold) delta *= rules.highEloGainFactor;
                } else {
                    delta = -k * side.expected * rules.loserLossFactor;
                }
                if (isDoubles) delta *= rules.doublesFactor * bonus;
                changes.push({ id, k, delta, won: side.won });
            }
        }

        for (const c of changes) {
            const s = stateOf(c.id);
            const before = s.rating;
            const after = Math.max(rules.ratingFloor, round2(before + c.delta));
            events.push({
                player_id: c.id, match_id: m.match_id, seq: seq++, kind: 'match', event_date: date,
                result: c.won ? 'win' : 'loss', format: m.format,
                rating_before: before, rating_after: after, delta: round2(after - before), k_factor: c.k,
            });
            s.rating = after;
            s.matches += 1;
            s.lastDate = date;
        }

        if (isDoubles) {
            for (const side of [m.sideA, m.sideB]) {
                if (side.length === 2 && side[0] != null && side[1] != null) pairsSeen.add(pairKey(side[0], side[1]));
            }
        }
    }

    return events;
}

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

export type Tier = 'gold' | 'silver' | 'bronze';

export interface PlayerStanding {
    player_id: number;
    rating: number;
    rank: number | null;
    tier: Tier | null;
    matches: number;
    wins: number;
    losses: number;
    /** Rating change over the last 7 days (including decay) */
    change7d: number;
    lastMatchDate: string | null;
}

function ratingAt(events: RatingEvent[], asOf: string, rules: EloRules): { rating: number; played: boolean } {
    // events: one player's events sorted by seq
    let rating = rules.initialRating;
    let lastMatch: string | null = null;
    let played = false;
    for (const e of events) {
        if (e.event_date > asOf) break;
        rating = e.rating_after;
        if (e.kind === 'match') {
            lastMatch = e.event_date;
            played = true;
        }
    }
    return { rating: played ? applyDecay(rating, lastMatch, asOf, rules) : rating, played };
}

export function tierForPosition(index: number, total: number, rules: EloRules): Tier {
    const goldCount = Math.ceil((total * rules.goldTopPercent) / 100);
    const silverCount = Math.ceil((total * rules.silverTopPercent) / 100);
    if (index < goldCount) return 'gold';
    if (index < silverCount) return 'silver';
    return 'bronze';
}

/**
 * Current standings for every player that appears in the history.
 * Players without any rated match are not ranked.
 */
export function computeStandings(events: RatingEvent[], rules: EloRules, today: string = toISODate(new Date())): Map<number, PlayerStanding> {
    const byPlayer = new Map<number, RatingEvent[]>();
    for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
        const list = byPlayer.get(e.player_id) || [];
        list.push(e);
        byPlayer.set(e.player_id, list);
    }

    const weekAgo = addDays(today, -7);
    const standings: PlayerStanding[] = [];
    for (const [player_id, list] of byPlayer) {
        const now = ratingAt(list, today, rules);
        if (!now.played) continue;
        const before = ratingAt(list, weekAgo, rules);
        const matchEvents = list.filter(e => e.kind === 'match');
        standings.push({
            player_id,
            rating: now.rating,
            rank: null,
            tier: null,
            matches: matchEvents.length,
            wins: matchEvents.filter(e => e.result === 'win').length,
            losses: matchEvents.filter(e => e.result === 'loss').length,
            change7d: round2(now.rating - before.rating),
            lastMatchDate: matchEvents.length ? matchEvents[matchEvents.length - 1].event_date : null,
        });
    }

    standings.sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.player_id - b.player_id);
    standings.forEach((s, i) => {
        s.rank = i + 1;
        s.tier = tierForPosition(i, standings.length, rules);
    });

    return new Map(standings.map(s => [s.player_id, s]));
}

// ---------------------------------------------------------------------------
// Converting DB matches into engine input
// ---------------------------------------------------------------------------

export interface DbMatchForElo {
    match_id: number;
    match_date: string;
    completed_at?: string | null;
    status?: string | null;
    format?: string | null;
    final_result?: string | null;
    match_players?: { player_id: number | null; side: 'A' | 'B' | string }[] | null;
    sets?: { games_side_a: number | null; games_side_b: number | null }[] | null;
}

/** Winner from final_result (side A perspective), falling back to sets won. */
export function winnerOf(m: DbMatchForElo): 'A' | 'B' | null {
    if (m.final_result === 'win') return 'A';
    if (m.final_result === 'loss') return 'B';
    const sets = m.sets || [];
    let a = 0;
    let b = 0;
    for (const s of sets) {
        const ga = s.games_side_a ?? 0;
        const gb = s.games_side_b ?? 0;
        if (ga > gb) a++;
        else if (gb > ga) b++;
    }
    if (a > b) return 'A';
    if (b > a) return 'B';
    return null;
}

export function toEloMatch(m: DbMatchForElo): EloMatchInput | null {
    if (m.status && m.status !== 'completed') return null;
    const winner = winnerOf(m);
    if (!winner) return null;
    const players = m.match_players || [];
    const sideA = players.filter(p => p.side === 'A').map(p => p.player_id ?? null);
    const sideB = players.filter(p => p.side === 'B').map(p => p.player_id ?? null);
    if (sideA.length === 0 || sideB.length === 0) return null;
    const format: 'singles' | 'doubles' = m.format === 'doubles' || sideA.length > 1 || sideB.length > 1 ? 'doubles' : 'singles';
    return {
        match_id: m.match_id,
        match_date: m.match_date.slice(0, 10),
        order_key: m.completed_at || null,
        format,
        winner,
        sideA,
        sideB,
    };
}
