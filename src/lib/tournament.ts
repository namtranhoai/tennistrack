/**
 * Round-robin tournament logic: schedule generation, score parsing and
 * standings with tie-breakers. Pure functions only (no database access).
 */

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
    parts.push(s.setsToWin === 1 ? `1 set to ${s.games}` : `Best of ${s.setsToWin * 2 - 1} sets to ${s.games}`);
    parts.push(`tiebreak at ${s.tiebreakAt}-${s.tiebreakAt}`);
    if (s.noAd) parts.push('no-ad');
    if (s.matchTiebreak && s.setsToWin > 1) parts.push('match tiebreak to 10 instead of the deciding set');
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
        if (!m) return { sets: [], error: `Cannot read "${part}". Use a format like 6-4 or 7-6(5)` };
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
    if (sets.length === 0) return { winner: null, problems: ['Enter the score.'] };
    let a = 0;
    let b = 0;
    sets.forEach((s, i) => {
        if (s.a === s.b) problems.push(`Set ${i + 1} cannot be a draw.`);
        if (a >= scoring.setsToWin || b >= scoring.setsToWin) problems.push(`Set ${i + 1} was played after the match was already won.`);
        if (isMatchTiebreakSet(s, i, scoring)) {
            const hi = Math.max(s.a, s.b);
            const lo = Math.min(s.a, s.b);
            const ok = (hi === 1 && lo === 0) || (hi === 10 && lo <= 8) || (hi > 10 && hi - lo === 2);
            if (!ok) problems.push(`Match tiebreak ${s.a}-${s.b} is not valid (first to 10, win by 2; or enter 1-0).`);
        } else {
            const hi = Math.max(s.a, s.b);
            const lo = Math.min(s.a, s.b);
            const g = scoring.games;
            const tb = scoring.tiebreakAt;
            const okNormal = hi === g && lo <= g - 2;
            const okExtended = tb >= g && hi === g + 1 && (lo === g - 1 || lo === g);
            const okTiebreak = tb < g && hi === tb + 1 && lo === tb;
            if (!okNormal && !okExtended && !okTiebreak) problems.push(`Set ${i + 1} (${s.a}-${s.b}) is not a valid score for sets to ${g}.`);
        }
        if (s.a > s.b) a++;
        else if (s.b > s.a) b++;
    });
    const winner = a >= scoring.setsToWin ? 'A' : b >= scoring.setsToWin ? 'B' : null;
    if (!winner && problems.length === 0) problems.push('The score is not finished yet.');
    return { winner, problems };
}

// ---------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------

export interface ScheduledGame {
    round: number;
    /** 1-based order in the day */
    matchNo: number;
    seedA: number;
    seedB: number;
    /** "HH:MM" or '' */
    time: string;
    court: string;
}

/**
 * Circle-method round robin for seeds 1..n. With an odd n, one seed rests
 * each round. Returns rounds of [seedA, seedB] pairings.
 */
export function roundRobinRounds(n: number): [number, number][][] {
    if (n < 2) return [];
    const seeds = Array.from({ length: n }, (_, i) => i + 1);
    if (n % 2 === 1) seeds.push(0); // 0 = bye
    const m = seeds.length;
    const rounds: [number, number][][] = [];
    let arr = seeds.slice();
    for (let r = 0; r < m - 1; r++) {
        const pairs: [number, number][] = [];
        for (let i = 0; i < m / 2; i++) {
            const x = arr[i];
            const y = arr[m - 1 - i];
            if (x !== 0 && y !== 0) {
                // alternate home/away so the first seed is not always side A
                pairs.push(r % 2 === 0 ? [Math.min(x, y), Math.max(x, y)] : [Math.max(x, y), Math.min(x, y)]);
            }
        }
        rounds.push(pairs);
        // rotate everything except the first element
        arr = [arr[0], arr[m - 1], ...arr.slice(1, m - 1)];
    }
    return rounds;
}

/** Seeds that rest in a round (odd fields, or incomplete hand-made rounds). */
export function restingSeeds(games: { seedA: number; seedB: number }[], allSeeds: number[]): number[] {
    const playing = new Set(games.flatMap(g => [g.seedA, g.seedB]));
    return allSeeds.filter(s => !playing.has(s));
}

/**
 * Slot index (a time when up to `courts` games run together) for games in
 * day order. A new round always starts a new slot, so a pair never has two
 * games at once.
 */
export function assignSlots(games: { round: number }[], courts: number): number[] {
    const c = Math.max(1, courts);
    const slots: number[] = [];
    let slot = -1;
    let used = c;
    let round: number | null = null;
    for (const g of games) {
        if (g.round !== round || used >= c) {
            slot++;
            used = 0;
            round = g.round;
        }
        slots.push(slot);
        used++;
    }
    return slots;
}

/** Penalty for an ordered list of games: number of back-to-back appearances. */
export function schedulePenalty(order: { round: number; seedA: number; seedB: number }[], courts: number): number {
    const slotIdx = assignSlots(order, courts);
    const slots = new Map<number, number[]>();
    order.forEach((g, i) => slots.set(slotIdx[i], [...(slots.get(slotIdx[i]) || []), g.seedA, g.seedB]));
    let penalty = 0;
    for (const [s, list] of slots) {
        const next = slots.get(s + 1);
        if (next) for (const seed of new Set(list)) if (next.includes(seed)) penalty += 1;
    }
    return penalty;
}

/** Small deterministic PRNG so "Generate" gives the same result every time. */
function mulberry32(seed: number) {
    return () => {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/** Adds minutes to "HH:MM". */
export function addMinutes(time: string, minutes: number): string {
    const m = time.match(/^(\d{1,2}):(\d{2})/);
    if (!m) return '';
    const total = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + minutes;
    const h = Math.floor(total / 60) % 24;
    const mm = total % 60;
    return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Builds a full day schedule. Keeps rounds together (so each round has its
 * resting pair) but reorders rounds and games inside each round so that as
 * few pairs as possible play two slots in a row.
 */
export function generateSchedule(
    n: number,
    opts: { courts: number; startTime: string; slotMinutes: number; iterations?: number }
): ScheduledGame[] {
    const rounds = roundRobinRounds(n);
    if (rounds.length === 0) return [];
    const courts = Math.max(1, opts.courts);
    const rand = mulberry32(n * 7919 + courts);

    const flatten = (rs: [number, number][][]) =>
        rs.flatMap((r, ri) => r.map(([seedA, seedB]) => ({ round: ri + 1, seedA, seedB })));
    let best = rounds;
    let bestPenalty = schedulePenalty(flatten(rounds), courts);
    const iterations = opts.iterations ?? 4000;
    for (let i = 0; i < iterations && bestPenalty > 0; i++) {
        const candidate = shuffle(rounds, rand).map(r => shuffle(r, rand));
        const p = schedulePenalty(flatten(candidate), courts);
        if (p < bestPenalty) {
            best = candidate;
            bestPenalty = p;
        }
    }

    const flat = flatten(best);
    const slots = assignSlots(flat, courts);
    return flat.map((g, i) => ({
        round: g.round,
        matchNo: i + 1,
        seedA: g.seedA,
        seedB: g.seedB,
        time: opts.startTime ? addMinutes(opts.startTime, slots[i] * opts.slotMinutes) : '',
        court: courts > 1 ? String(slots.slice(0, i).filter(s => s === slots[i]).length + 1) : '',
    }));
}

export interface ScheduleIssue {
    level: 'error' | 'warning';
    message: string;
}

/** Checks a (possibly hand-edited) schedule. */
export function checkSchedule(games: ScheduledGame[], seeds: number[], courts: number): ScheduleIssue[] {
    const issues: ScheduleIssue[] = [];
    const seen = new Map<string, number>();
    for (const g of games) {
        if (!g.seedA || !g.seedB) {
            issues.push({ level: 'error', message: `Match ${g.matchNo}: choose both pairs.` });
            continue;
        }
        if (g.seedA === g.seedB) issues.push({ level: 'error', message: `Match ${g.matchNo}: a pair cannot play itself.` });
        const key = [g.seedA, g.seedB].sort((a, b) => a - b).join('-');
        seen.set(key, (seen.get(key) || 0) + 1);
    }
    for (const [key, count] of seen) {
        if (count > 1) issues.push({ level: 'warning', message: `Pairs ${key.replace('-', ' and ')} meet ${count} times.` });
    }
    for (let i = 0; i < seeds.length; i++) {
        for (let j = i + 1; j < seeds.length; j++) {
            if (!seen.has(`${seeds[i]}-${seeds[j]}`)) issues.push({ level: 'warning', message: `Pairs ${seeds[i]} and ${seeds[j]} never meet.` });
        }
    }
    const byRound = new Map<number, ScheduledGame[]>();
    games.forEach(g => byRound.set(g.round, [...(byRound.get(g.round) || []), g]));
    for (const [round, list] of byRound) {
        const ids = list.flatMap(g => [g.seedA, g.seedB]).filter(Boolean);
        if (new Set(ids).size !== ids.length) issues.push({ level: 'warning', message: `Round ${round}: a pair plays more than once.` });
    }
    // back-to-back, based on the time if set, otherwise on the order
    const ordered = games.slice().sort((x, y) => x.matchNo - y.matchNo);
    const useTimes = ordered.every(g => g.time);
    const slotIdx = assignSlots(ordered, courts);
    const slotKey = (g: ScheduledGame, i: number) => (useTimes ? g.time : String(slotIdx[i]).padStart(4, '0'));
    const slotList: string[] = [];
    const slotSeeds = new Map<string, number[]>();
    ordered.forEach((g, i) => {
        const k = slotKey(g, i);
        if (!slotSeeds.has(k)) {
            slotSeeds.set(k, []);
            slotList.push(k);
        }
        slotSeeds.get(k)!.push(g.seedA, g.seedB);
    });
    slotList.sort();
    let backToBack = 0;
    for (let i = 0; i < slotList.length; i++) {
        const list = slotSeeds.get(slotList[i])!.filter(Boolean);
        if (new Set(list).size !== list.length) issues.push({ level: 'error', message: `A pair is booked twice at ${useTimes ? slotList[i] : 'the same time'}.` });
        const next = slotSeeds.get(slotList[i + 1] ?? '');
        if (next) {
            for (const s of new Set(list)) {
                if (!next.includes(s)) continue;
                backToBack++;
                if (courts <= 1) issues.push({ level: 'warning', message: `Pair ${s} plays two matches in a row${useTimes ? ` (${slotList[i]} and ${slotList[i + 1]})` : ''}.` });
            }
        }
    }
    if (courts > 1 && backToBack > 0) {
        issues.push({ level: 'warning', message: `${backToBack} time(s) a pair plays two slots in a row (normal when every court is busy each round).` });
    }
    return issues;
}

// ---------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------

export interface StandingsGame {
    pairA: number;
    pairB: number;
    winner: 'A' | 'B' | null;
    sets: { a: number; b: number }[];
}

export interface StandingRow {
    pairId: number;
    seed: number;
    played: number;
    won: number;
    lost: number;
    points: number;
    setsWon: number;
    setsLost: number;
    gamesWon: number;
    gamesLost: number;
    rank: number;
    /** Why this pair is ahead of the next one with equal points */
    tiebreakNote: string | null;
}

/**
 * Ranking: points (wins × pointsForWin), then among pairs still level:
 *   1. head-to-head wins between the tied pairs only
 *   2. set difference, 3. game difference, 4. games won (all matches)
 *   5. seed number (pre-tournament order)
 * A match tiebreak counts as one set and as a 1-0 game.
 */
export function computeTournamentStandings(
    pairs: { id: number; seed: number }[],
    games: StandingsGame[],
    scoring: TournamentScoring,
    pointsForWin = 1
): StandingRow[] {
    const rows = new Map<number, StandingRow>();
    for (const p of pairs) {
        rows.set(p.id, {
            pairId: p.id, seed: p.seed, played: 0, won: 0, lost: 0, points: 0,
            setsWon: 0, setsLost: 0, gamesWon: 0, gamesLost: 0, rank: 0, tiebreakNote: null,
        });
    }
    const finished = games.filter(g => g.winner && rows.has(g.pairA) && rows.has(g.pairB));
    for (const g of finished) {
        const a = rows.get(g.pairA)!;
        const b = rows.get(g.pairB)!;
        a.played++;
        b.played++;
        if (g.winner === 'A') { a.won++; b.lost++; a.points += pointsForWin; }
        else { b.won++; a.lost++; b.points += pointsForWin; }
        g.sets.forEach((s, i) => {
            const mtb = isMatchTiebreakSet(s, i, scoring);
            const ga = mtb ? (s.a > s.b ? 1 : 0) : s.a;
            const gb = mtb ? (s.b > s.a ? 1 : 0) : s.b;
            a.gamesWon += ga; a.gamesLost += gb;
            b.gamesWon += gb; b.gamesLost += ga;
            if (s.a > s.b) { a.setsWon++; b.setsLost++; }
            else if (s.b > s.a) { b.setsWon++; a.setsLost++; }
        });
    }

    const h2hWins = (id: number, group: Set<number>) =>
        finished.filter(g =>
            group.has(g.pairA) && group.has(g.pairB) &&
            ((g.winner === 'A' && g.pairA === id) || (g.winner === 'B' && g.pairB === id))
        ).length;

    const all = [...rows.values()];
    const byPoints = new Map<number, StandingRow[]>();
    all.forEach(r => byPoints.set(r.points, [...(byPoints.get(r.points) || []), r]));

    const ordered: StandingRow[] = [];
    for (const pts of [...byPoints.keys()].sort((x, y) => y - x)) {
        const group = byPoints.get(pts)!;
        const ids = new Set(group.map(r => r.pairId));
        const keys = new Map(group.map(r => [r.pairId, {
            h2h: group.length > 1 ? h2hWins(r.pairId, ids) : 0,
            setDiff: r.setsWon - r.setsLost,
            gameDiff: r.gamesWon - r.gamesLost,
            gamesWon: r.gamesWon,
        }]));
        group.sort((x, y) => {
            const kx = keys.get(x.pairId)!;
            const ky = keys.get(y.pairId)!;
            return ky.h2h - kx.h2h || ky.setDiff - kx.setDiff || ky.gameDiff - kx.gameDiff || ky.gamesWon - kx.gamesWon || x.seed - y.seed;
        });
        for (let i = 0; i < group.length - 1; i++) {
            const kx = keys.get(group[i].pairId)!;
            const ky = keys.get(group[i + 1].pairId)!;
            group[i].tiebreakNote =
                kx.h2h !== ky.h2h ? 'head-to-head' :
                kx.setDiff !== ky.setDiff ? 'set difference' :
                kx.gameDiff !== ky.gameDiff ? 'game difference' :
                kx.gamesWon !== ky.gamesWon ? 'games won' : 'seed';
        }
        ordered.push(...group);
    }
    ordered.forEach((r, i) => { r.rank = i + 1; });
    return ordered;
}

// ---------------------------------------------------------------------
// Text export (for chat apps)
// ---------------------------------------------------------------------

export function pairLabel(p: { player1_name: string; player2_name: string | null } | undefined): string {
    if (!p) return '?';
    return p.player2_name ? `${p.player1_name} & ${p.player2_name}` : p.player1_name;
}

export function timeLabel(t: string | null | undefined): string {
    if (!t) return '';
    return t.slice(0, 5).replace(/^0(\d)/, '$1');
}

// ---------------------------------------------------------------------
// Import a hand-written schedule
// ---------------------------------------------------------------------

export interface ImportedSchedule {
    /** Pairs in order of first appearance (seed = index + 1) */
    pairs: string[][];
    games: ScheduledGame[];
    warnings: string[];
}

const normalizeName = (s: string) => s.trim().replace(/\s+/g, ' ');
const pairKey = (names: string[]) => names.map(n => normalizeName(n).toLowerCase()).sort().join(' & ');

/**
 * Reads a schedule written like:
 *
 *   VÒNG 1 — Cặp 5 nghỉ          (or "Round 1")
 *   - Trận 1 | 7:05               (or "Match 1 | 7:05 | Court 2")
 *     Kien Doan & Mike Bui — Nam Vien & Duy Hoang
 *
 * The two sides may be split by "—", "–", " - " or "vs"; partners by "&",
 * "/" or "+". Lines such as "Tỷ số: ____" are ignored.
 */
export function parseScheduleText(text: string): ImportedSchedule {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const pairs: string[][] = [];
    const seedByKey = new Map<string, number>();
    const games: ScheduledGame[] = [];
    const warnings: string[] = [];
    let round = 0;
    let pending: { matchNo: number | null; time: string; court: string } | null = null;

    const seedFor = (side: string): number => {
        const names = side.split(/\s*(?:&|\/|\+|,| and | và )\s*/i).map(normalizeName).filter(Boolean);
        const key = pairKey(names);
        if (!seedByKey.has(key)) {
            pairs.push(names);
            seedByKey.set(key, pairs.length);
        }
        return seedByKey.get(key)!;
    };

    for (const raw of lines) {
        const line = raw.replace(/^[-*•]\s*/, '');
        const roundMatch = line.match(/^(?:vòng|vong|round|r)\s*(\d+)/i);
        if (roundMatch) {
            round = parseInt(roundMatch[1], 10);
            pending = null;
            continue;
        }
        const matchHeader = line.match(/^(?:trận|tran|match|game|m)\s*(\d+)(.*)$/i);
        if (matchHeader) {
            const rest = matchHeader[2];
            const time = rest.match(/(\d{1,2})[:h.](\d{2})/);
            const court = rest.match(/(?:sân|san|court)\s*(\w+)/i);
            pending = {
                matchNo: parseInt(matchHeader[1], 10),
                time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : '',
                court: court ? court[1] : '',
            };
            continue;
        }
        if (/^(?:tỷ số|ty so|score|kết quả)/i.test(line)) continue;
        const sides = line.split(/\s+(?:—|–|-|vs\.?|v)\s+/i);
        if (sides.length === 2 && sides[0] && sides[1]) {
            const seedA = seedFor(sides[0]);
            const seedB = seedFor(sides[1]);
            games.push({
                round: round || 1,
                matchNo: pending?.matchNo ?? games.length + 1,
                seedA,
                seedB,
                time: pending?.time ?? '',
                court: pending?.court ?? '',
            });
            pending = null;
        }
    }

    games.sort((a, b) => a.matchNo - b.matchNo);
    games.forEach((g, i) => {
        if (g.matchNo !== i + 1) warnings.push(`Match numbers were renumbered (found ${g.matchNo} at position ${i + 1}).`);
        g.matchNo = i + 1;
    });
    const sizes = new Set(pairs.map(p => p.length));
    if (sizes.size > 1) warnings.push('Some sides have a different number of players.');
    if (games.length === 0) warnings.push('No matches found. Each match needs a line like "Name A & Name B — Name C & Name D".');
    return { pairs, games, warnings: [...new Set(warnings)].slice(0, 3) };
}
