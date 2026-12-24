/**
 * Draws: round robin, groups and knockout brackets with seeds and byes.
 * Pure functions only (no database access).
 */
import { language, tr } from '../i18n';
import { roundRobinRounds } from './schedule';

export type DrawType = 'round_robin' | 'groups_knockout' | 'knockout';

export interface DrawSettings {
    /** Number of groups (groups + knockout) */
    groups: number;
    /** How many of each group go through to the knockout */
    qualifiers: number;
    /** Play a match for 3rd place */
    thirdPlace: boolean;
    /** How many times each pair meets in a round robin or group (1 or 2) */
    legs: number;
}

export const DEFAULT_DRAW_SETTINGS: DrawSettings = { groups: 2, qualifiers: 2, thirdPlace: false, legs: 1 };

export function normalizeDrawSettings(raw: unknown): DrawSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const int = (v: unknown, d: number, min: number, max: number) =>
        typeof v === 'number' && Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : d;
    return {
        groups: int(r.groups, DEFAULT_DRAW_SETTINGS.groups, 2, 32),
        qualifiers: int(r.qualifiers, DEFAULT_DRAW_SETTINGS.qualifiers, 1, 8),
        thirdPlace: r.thirdPlace === true,
        legs: int(r.legs, DEFAULT_DRAW_SETTINGS.legs, 1, 2),
    };
}

export type DrawStage = 'group' | 'knockout' | 'third_place';

/** One match of a draw, before it is saved. Matches refer to each other by `key`. */
export interface DrawMatch {
    key: string;
    stage: DrawStage;
    group_no: number | null;
    /** Playing order inside the event: a match never comes before one it depends on */
    round_no: number;
    bracket_round: number | null;
    bracket_pos: number | null;
    /** Entry ids; null = decided later */
    a: number | null;
    b: number | null;
    /** '2:1' = group 2, 1st place */
    source_a: string | null;
    source_b: string | null;
    next: { key: string; slot: 'A' | 'B' } | null;
    loser_next: { key: string; slot: 'A' | 'B' } | null;
}

export interface DrawEntry {
    pair_id: number;
    seed: number;
    group_no: number | null;
}

export interface Draw {
    entries: DrawEntry[];
    matches: DrawMatch[];
}

/** 1 = A, 2 = B, ... */
export function groupName(no: number): string {
    return no <= 26 ? String.fromCharCode(64 + no) : `${no}`;
}

export function ordinal(n: number): string {
    if (language === 'vi') return `hạng ${n}`;
    const tail = n % 100;
    if (tail >= 11 && tail <= 13) return `${n}th`;
    return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/** '2:1' -> "1st of group B" */
export function sourceLabel(source: string | null | undefined): string | null {
    const m = source?.match(/^(\d+):(\d+)$/);
    return m ? tr('{ordinal} of group {groupName}', { ordinal: ordinal(Number(m[2])), groupName: groupName(Number(m[1])) }) : null;
}

export function bracketSize(n: number): number {
    let size = 2;
    while (size < n) size *= 2;
    return size;
}

/**
 * Seed numbers from top to bottom of a bracket: 1 and 2 can only meet in the
 * final, 1-4 in the semi-finals, and so on. [1, 4, 3, 2] for four.
 */
export function seedPositions(size: number): number[] {
    let order = [1];
    while (order.length < size) {
        const n = order.length * 2;
        // Keep the better seed of each half on the outside (1 at the top, 2 at the bottom)
        order = order.flatMap((s, i) => (i % 2 === 0 ? [s, n + 1 - s] : [n + 1 - s, s]));
    }
    return order;
}

/** What starts in a bracket place: an entry, a group place, or nobody (bye). */
export type BracketSlot = { pair: number } | { source: string } | null;

/** Names the round by how many rounds are left: Final, Semi-finals, ... */
export function bracketRoundName(round: number, totalRounds: number): string {
    const left = totalRounds - round;
    if (left === 0) return tr('Final');
    if (left === 1) return tr('Semi-finals');
    if (left === 2) return tr('Quarter-finals');
    return tr('Round of {x}', { x: 2 ** (left + 1) });
}

/**
 * Builds the matches of a bracket. `slots` go from top to bottom and their
 * number is a power of two. A place facing a bye goes straight to the next
 * round, without a match.
 */
export function buildBracket(slots: BracketSlot[], opts: { thirdPlace: boolean; firstRoundNo: number }): DrawMatch[] {
    const rounds = Math.log2(slots.length);
    if (!Number.isInteger(rounds) || rounds < 1) throw new Error(tr('A bracket needs 2, 4, 8, 16... places'));
    const key = (r: number, p: number) => `K${r}-${p}`;
    const matches: DrawMatch[] = [];
    const byKey = new Map<string, DrawMatch>();

    let current: BracketSlot[] = slots;
    // Places filled by the winner of a match rather than by an entry
    let feeders: (string | null)[] = slots.map(() => null);
    for (let r = 1; r <= rounds; r++) {
        const nextSlots: BracketSlot[] = [];
        const nextFeeders: (string | null)[] = [];
        for (let p = 1; p <= current.length / 2; p++) {
            const i = (p - 1) * 2;
            const sides = [0, 1].map(k => ({ slot: current[i + k], feeder: feeders[i + k] }));
            const present = sides.filter(s => s.slot || s.feeder);
            if (present.length < 2) {
                nextSlots.push(present[0]?.slot ?? null);
                nextFeeders.push(present[0]?.feeder ?? null);
                continue;
            }
            const m: DrawMatch = {
                key: key(r, p), stage: 'knockout', group_no: null, round_no: opts.firstRoundNo + r - 1, bracket_round: r, bracket_pos: p,
                a: null, b: null, source_a: null, source_b: null, next: null, loser_next: null,
            };
            sides.forEach((s, k) => {
                const slot = k === 0 ? 'A' : 'B';
                if (s.feeder) byKey.get(s.feeder)!.next = { key: m.key, slot };
                else if (s.slot && 'pair' in s.slot) m[slot === 'A' ? 'a' : 'b'] = s.slot.pair;
                else if (s.slot) m[slot === 'A' ? 'source_a' : 'source_b'] = s.slot.source;
            });
            matches.push(m);
            byKey.set(m.key, m);
            nextSlots.push(null);
            nextFeeders.push(m.key);
        }
        current = nextSlots;
        feeders = nextFeeders;
    }

    const final = matches[matches.length - 1];
    const semis = matches.filter(m => m.next?.key === final?.key);
    if (opts.thirdPlace && semis.length === 2) {
        const third: DrawMatch = {
            key: 'T', stage: 'third_place', group_no: null, round_no: final.round_no, bracket_round: final.bracket_round, bracket_pos: 2,
            a: null, b: null, source_a: null, source_b: null, next: null, loser_next: null,
        };
        semis.forEach((m, i) => { m.loser_next = { key: third.key, slot: i === 0 ? 'A' : 'B' }; });
        matches.splice(matches.length - 1, 0, third); // third place before the final
    }
    return matches;
}

/** Knockout for entries in seed order (best first). Byes go to the best seeds. */
export function knockoutDraw(pairIds: number[], settings: DrawSettings): Draw {
    const size = bracketSize(pairIds.length);
    const slots = seedPositions(size).map<BracketSlot>(s => (s <= pairIds.length ? { pair: pairIds[s - 1] } : null));
    return {
        entries: pairIds.map((pair_id, i) => ({ pair_id, seed: i + 1, group_no: null })),
        matches: buildBracket(slots, { thirdPlace: settings.thirdPlace, firstRoundNo: 1 }),
    };
}

/** Snake order: 1-2-3-4 then 4-3-2-1, so groups are about equally strong. */
export function assignGroups(count: number, groups: number): number[] {
    return Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / groups);
        const col = i % groups;
        return (row % 2 === 0 ? col : groups - 1 - col) + 1;
    });
}

function groupMatches(pairIds: number[], groupNo: number | null, legs: number): DrawMatch[] {
    const rounds = roundRobinRounds(pairIds.length);
    const out: DrawMatch[] = [];
    for (let leg = 0; leg < legs; leg++) {
        rounds.forEach((round, r) => round.forEach(([x, y], i) => {
            const [a, b] = leg === 0 ? [x, y] : [y, x];
            out.push({
                key: `G${groupNo ?? 0}-${leg * rounds.length + r + 1}-${i + 1}`,
                stage: 'group', group_no: groupNo, round_no: leg * rounds.length + r + 1, bracket_round: null, bracket_pos: null,
                a: pairIds[a - 1], b: pairIds[b - 1], source_a: null, source_b: null, next: null, loser_next: null,
            });
        }));
    }
    return out;
}

/**
 * Bracket places for group qualifiers. Group winners are the top seeds, then
 * second places and so on; inside a tier, places are swapped so that people
 * from the same group meet again as late as possible.
 */
export function qualifierSlots(groups: number, qualifiers: number): BracketSlot[] {
    const total = groups * qualifiers;
    const size = bracketSize(total);
    const seeds: string[] = [];
    for (let place = 1; place <= qualifiers; place++) for (let g = 1; g <= groups; g++) seeds.push(`${g}:${place}`);
    const positions = seedPositions(size);
    const posOf = new Map(positions.map((s, i) => [s, i]));

    /** Rounds until two bracket places can meet (1 = first round). */
    const meet = (x: number, y: number) => {
        let r = 0;
        while (x !== y) { x >>= 1; y >>= 1; r++; }
        return r;
    };
    const cost = (list: string[]) => {
        let c = 0;
        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                if (list[i].split(':')[0] === list[j].split(':')[0]) c += 8 ** (Math.log2(size) - meet(posOf.get(i + 1)!, posOf.get(j + 1)!));
            }
        }
        return c;
    };
    let best = cost(seeds);
    for (let improved = true; improved;) {
        improved = false;
        for (let tier = 1; tier < qualifiers; tier++) {
            for (let i = tier * groups; i < (tier + 1) * groups; i++) {
                for (let j = i + 1; j < (tier + 1) * groups; j++) {
                    [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
                    const c = cost(seeds);
                    if (c < best) { best = c; improved = true; }
                    else [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
                }
            }
        }
    }
    return positions.map(s => (s <= total ? { source: seeds[s - 1] } : null));
}

/** Entries in seed order -> groups, then a bracket for the qualifiers. */
export function groupsKnockoutDraw(pairIds: number[], settings: DrawSettings, groupOf = assignGroups(pairIds.length, settings.groups)): Draw {
    const matches: DrawMatch[] = [];
    for (let g = 1; g <= settings.groups; g++) {
        matches.push(...groupMatches(pairIds.filter((_, i) => groupOf[i] === g), g, settings.legs));
    }
    const groupRounds = Math.max(0, ...matches.map(m => m.round_no));
    matches.sort((x, y) => x.round_no - y.round_no);
    matches.push(...buildBracket(qualifierSlots(settings.groups, settings.qualifiers), { thirdPlace: settings.thirdPlace, firstRoundNo: groupRounds + 1 }));
    return { entries: pairIds.map((pair_id, i) => ({ pair_id, seed: i + 1, group_no: groupOf[i] })), matches };
}

/** Why a draw cannot be made yet, or null. */
export function drawProblem(type: DrawType, count: number, settings: DrawSettings): string | null {
    if (count < 2) return tr('At least 2 confirmed entries are needed.');
    if (type === 'groups_knockout') {
        const smallest = Math.floor(count / settings.groups);
        if (smallest < 2) return tr('{groups} groups need at least {x} entries.', { groups: settings.groups, x: settings.groups * 2 });
        if (settings.qualifiers > smallest) return tr('The smallest group has {smallest} entries, so {qualifiers} cannot go through.', { smallest, qualifiers: settings.qualifiers });
    }
    return null;
}

export function makeDraw(type: DrawType, pairIds: number[], settings: DrawSettings): Draw {
    const problem = drawProblem(type, pairIds.length, settings);
    if (problem) throw new Error(problem);
    if (type === 'knockout') return knockoutDraw(pairIds, settings);
    if (type === 'groups_knockout') return groupsKnockoutDraw(pairIds, settings);
    return {
        entries: pairIds.map((pair_id, i) => ({ pair_id, seed: i + 1, group_no: null })),
        matches: groupMatches(pairIds, null, settings.legs),
    };
}

/** Number of matches a draw will have, for planning. */
export function countMatches(type: DrawType, count: number, settings: DrawSettings): number {
    return drawProblem(type, count, settings) ? 0 : makeDraw(type, Array.from({ length: count }, (_, i) => i + 1), settings).matches.length;
}

/** Keeps the first `seeded` entries in place and shuffles the rest (the draw of lots). */
export function shuffleUnseeded<T>(list: T[], seeded: number, random: () => number = Math.random): T[] {
    const out = list.slice();
    for (let i = out.length - 1; i > seeded; i--) {
        const j = seeded + Math.floor(random() * (i - seeded + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}
