import { tr } from '../i18n';
/** Round-robin schedule generation and checks. Pure functions only (no database access). */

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
            issues.push({ level: 'error', message: tr('Match {matchNo}: choose both pairs.', { matchNo: g.matchNo }) });
            continue;
        }
        if (g.seedA === g.seedB) issues.push({ level: 'error', message: tr('Match {matchNo}: a pair cannot play itself.', { matchNo: g.matchNo }) });
        const key = [g.seedA, g.seedB].sort((a, b) => a - b).join('-');
        seen.set(key, (seen.get(key) || 0) + 1);
    }
    for (const [key, count] of seen) {
        if (count > 1) issues.push({ level: 'warning', message: tr('Pairs {replace} meet {count} times.', { replace: key.replace('-', ' and '), count }) });
    }
    for (let i = 0; i < seeds.length; i++) {
        for (let j = i + 1; j < seeds.length; j++) {
            if (!seen.has(`${seeds[i]}-${seeds[j]}`)) issues.push({ level: 'warning', message: tr('Pairs {x} and {x2} never meet.', { x: seeds[i], x2: seeds[j] }) });
        }
    }
    const byRound = new Map<number, ScheduledGame[]>();
    games.forEach(g => byRound.set(g.round, [...(byRound.get(g.round) || []), g]));
    for (const [round, list] of byRound) {
        const ids = list.flatMap(g => [g.seedA, g.seedB]).filter(Boolean);
        if (new Set(ids).size !== ids.length) issues.push({ level: 'warning', message: tr('Round {round}: a pair plays more than once.', { round }) });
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
        if (new Set(list).size !== list.length) issues.push({ level: 'error', message: tr('A pair is booked twice at {x}.', { x: useTimes ? slotList[i] : tr('the same time') }) });
        const next = slotSeeds.get(slotList[i + 1] ?? '');
        if (next) {
            for (const s of new Set(list)) {
                if (!next.includes(s)) continue;
                backToBack++;
                if (courts <= 1) issues.push({ level: 'warning', message: tr('Pair {s} plays two matches in a row{x}.', { s, x: useTimes ? tr(' ({x} and {x2})', { x: slotList[i], x2: slotList[i + 1] }) : '' }) });
            }
        }
    }
    if (courts > 1 && backToBack > 0) {
        issues.push({ level: 'warning', message: tr('{backToBack} time(s) a pair plays two slots in a row (normal when every court is busy each round).', { backToBack }) });
    }
    return issues;
}
