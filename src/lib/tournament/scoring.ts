import { tr } from '../i18n';
/** Tournament scoring rules and score-line parsing/validation. Pure functions only (no database access). */

export interface TournamentScoring {
    /** Sets needed to win the match (1 = one set, 2 = best of three) */
    setsToWin: number;
    /** Games needed to win a set (6, or 4 for short sets) */
    games: number;
    /** Score at which a tiebreak is played (usually equal to `games`) */
    tiebreakAt: number;
    /** No-advantage scoring (deciding point at deuce) */
    noAd: boolean;
    /** Deciding set replaced by a match tiebreak to 10 */
    matchTiebreak: boolean;
}

export const DEFAULT_SCORING: TournamentScoring = {
    setsToWin: 1,
    games: 6,
    tiebreakAt: 6,
    noAd: true,
    matchTiebreak: false,
};

export function normalizeScoring(raw: unknown): TournamentScoring {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
    const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
    return {
        setsToWin: num(r.setsToWin, DEFAULT_SCORING.setsToWin),
        games: num(r.games, DEFAULT_SCORING.games),
        tiebreakAt: num(r.tiebreakAt, DEFAULT_SCORING.tiebreakAt),
        noAd: bool(r.noAd, DEFAULT_SCORING.noAd),
        matchTiebreak: bool(r.matchTiebreak, DEFAULT_SCORING.matchTiebreak),
    };
}

export function describeScoring(s: TournamentScoring): string {
    const parts: string[] = [];
    parts.push(s.setsToWin === 1 ? tr('1 set to {games}', { games: s.games }) : tr('Best of {x} sets to {games}', { x: s.setsToWin * 2 - 1, games: s.games }));
    parts.push(tr('tiebreak at {tiebreakAt}-{tiebreakAt}', { tiebreakAt: s.tiebreakAt }));
    if (s.noAd) parts.push('no-ad');
    if (s.matchTiebreak && s.setsToWin > 1) parts.push(tr('match tiebreak to 10 instead of the deciding set'));
    return parts.join(', ');
}

// ---------------------------------------------------------------------
// Score parsing / validation
// ---------------------------------------------------------------------

export interface ScoreSet {
    a: number;
    b: number;
    /** Loser's points in the tiebreak, e.g. "7-6(5)" → "5" */
    tiebreak: string | null;
}

/** Parses "6-4 3-6 10-8", "6/4, 7-6(5)" … (side A first). */
export function parseScoreLine(score: string): { sets: ScoreSet[]; error: string | null } {
    const trimmed = score.trim();
    if (!trimmed) return { sets: [], error: null };
    const parts = trimmed.split(/[\s,;]+/).filter(Boolean);
    const sets: ScoreSet[] = [];
    for (const part of parts) {
        const m = part.match(/^(\d{1,2})\s*[-/:]\s*(\d{1,2})(?:\((\d{1,2})\))?$/);
        if (!m) return { sets: [], error: tr('Cannot read "{part}". Use a format like 6-4 or 7-6(5)', { part }) };
        sets.push({ a: parseInt(m[1], 10), b: parseInt(m[2], 10), tiebreak: m[3] ?? null });
    }
    return { sets, error: null };
}

export function formatSets(sets: { a: number; b: number; tiebreak?: string | null }[]): string {
    return sets.map(s => `${s.a}-${s.b}${s.tiebreak ? `(${s.tiebreak})` : ''}`).join(' ');
}

/** True if this set is a match tiebreak (deciding "set" played to 10). */
export function isMatchTiebreakSet(set: { a: number; b: number }, index: number, scoring: TournamentScoring): boolean {
    void set;
    return scoring.matchTiebreak && scoring.setsToWin > 1 && index === scoring.setsToWin * 2 - 2;
}

/**
 * Checks a score against the tournament format. Returns the winner side
 * when the score is complete, plus human-readable problems.
 */
export function validateScore(sets: ScoreSet[], scoring: TournamentScoring): { winner: 'A' | 'B' | null; problems: string[] } {
    const problems: string[] = [];
    if (sets.length === 0) return { winner: null, problems: [tr('Enter the score.')] };
    let a = 0;
    let b = 0;
    sets.forEach((s, i) => {
        if (s.a === s.b) problems.push(tr('Set {x} cannot be a draw.', { x: i + 1 }));
        if (a >= scoring.setsToWin || b >= scoring.setsToWin) problems.push(tr('Set {x} was played after the match was already won.', { x: i + 1 }));
        if (isMatchTiebreakSet(s, i, scoring)) {
            const hi = Math.max(s.a, s.b);
            const lo = Math.min(s.a, s.b);
            const ok = (hi === 1 && lo === 0) || (hi === 10 && lo <= 8) || (hi > 10 && hi - lo === 2);
            if (!ok) problems.push(tr('Match tiebreak {a}-{b} is not valid (first to 10, win by 2; or enter 1-0).', { a: s.a, b: s.b }));
        } else {
            const hi = Math.max(s.a, s.b);
            const lo = Math.min(s.a, s.b);
            const g = scoring.games;
            const tb = scoring.tiebreakAt;
            const okNormal = hi === g && lo <= g - 2;
            const okExtended = tb >= g && hi === g + 1 && (lo === g - 1 || lo === g);
            const okTiebreak = tb < g && hi === tb + 1 && lo === tb;
            if (!okNormal && !okExtended && !okTiebreak) problems.push(tr('Set {x} ({a}-{b}) is not a valid score for sets to {g}.', { x: i + 1, a: s.a, b: s.b, g }));
        }
        if (s.a > s.b) a++;
        else if (s.b > s.a) b++;
    });
    const winner = a >= scoring.setsToWin ? 'A' : b >= scoring.setsToWin ? 'B' : null;
    if (!winner && problems.length === 0) problems.push(tr('The score is not finished yet.'));
    return { winner, problems };
}
