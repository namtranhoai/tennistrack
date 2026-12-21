/** Draw, bracket and schedule rules (pure functions, no browser needed). */
import { test, expect } from '@playwright/test';
import {
    assignGroups, bracketRoundName, DrawMatch, drawProblem, DrawSettings, makeDraw, qualifierSlots, seedPositions, shuffleUnseeded, sourceLabel,
} from '../src/lib/tournament/draw';
import { daysBetween, planSchedule, PlanMatch } from '../src/lib/tournament/planner';

const settings: DrawSettings = { groups: 2, qualifiers: 2, thirdPlace: false, legs: 1 };
const ids = (n: number) => Array.from({ length: n }, (_, i) => 100 + i + 1);

/** Plays a bracket: the better seed (lower id) always wins. Returns [champion, runner-up, losers per match]. */
function play(matches: DrawMatch[], groupPlace: (source: string) => number = () => 0) {
    const by = new Map(matches.map(m => [m.key, { ...m }]));
    let champion = 0;
    let runnerUp = 0;
    for (const { key } of matches.filter(m => m.stage !== 'group')) {
        const m = by.get(key)!;
        const a = m.a ?? (m.source_a ? groupPlace(m.source_a) : null);
        const b = m.b ?? (m.source_b ? groupPlace(m.source_b) : null);
        expect(a, `${key} side A is known when it is played`).toBeTruthy();
        expect(b, `${key} side B is known when it is played`).toBeTruthy();
        const [w, l] = a! < b! ? [a!, b!] : [b!, a!];
        if (m.next) by.get(m.next.key)![m.next.slot === 'A' ? 'a' : 'b'] = w;
        else if (m.stage === 'knockout') [champion, runnerUp] = [w, l];
        if (m.loser_next) by.get(m.loser_next.key)![m.loser_next.slot === 'A' ? 'a' : 'b'] = l;
    }
    return { champion, runnerUp };
}

test.describe('Draws', () => {
    test('seeds 1 and 2 can only meet in the final', () => {
        expect(seedPositions(4)).toEqual([1, 4, 3, 2]);
        for (const size of [2, 4, 8, 16, 32, 64]) {
            const p = seedPositions(size);
            expect([...p].sort((a, b) => a - b)).toEqual(Array.from({ length: size }, (_, i) => i + 1));
            for (let i = 0; i < size; i += 2) expect(p[i] + p[i + 1]).toBe(size + 1);
            expect(p.indexOf(1) < size / 2).not.toBe(p.indexOf(2) < size / 2);
        }
    });

    test('knockout works for every field from 2 to 40', () => {
        for (let n = 2; n <= 40; n++) {
            const d = makeDraw('knockout', ids(n), settings);
            expect(d.matches, `${n} entries`).toHaveLength(n - 1);
            const first = d.matches.flatMap(m => [m.a, m.b]).filter(Boolean);
            expect(new Set(first).size, 'everyone starts exactly once').toBe(n);
            expect(first).toHaveLength(n);
            expect(play(d.matches)).toEqual({ champion: 101, runnerUp: 102 });
            const third = makeDraw('knockout', ids(n), { ...settings, thirdPlace: true });
            expect(third.matches).toHaveLength(n >= 4 ? n : n - 1);
            play(third.matches);
        }
    });

    test('byes go to the best seeds', () => {
        const d = makeDraw('knockout', ids(6), settings);
        const firstRound = d.matches.filter(m => m.bracket_round === 1).flatMap(m => [m.a, m.b]).sort();
        expect(firstRound).toEqual([103, 104, 105, 106]);
    });

    test('groups are balanced and everyone in a group meets', () => {
        expect(assignGroups(8, 4)).toEqual([1, 2, 3, 4, 4, 3, 2, 1]);
        for (let groups = 2; groups <= 6; groups++) {
            for (let n = groups * 2; n <= groups * 5; n++) {
                const g = assignGroups(n, groups);
                const sizes = Array.from({ length: groups }, (_, i) => g.filter(x => x === i + 1).length);
                expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
                const d = makeDraw('groups_knockout', ids(n), { ...settings, groups });
                const group = d.matches.filter(m => m.stage === 'group');
                expect(group).toHaveLength(sizes.reduce((s, k) => s + (k * (k - 1)) / 2, 0));
                // Group A's winner is the best player, B's the second best...
                const r = play(d.matches, src => Number(src.split(':')[1]) * 100 + Number(src.split(':')[0]));
                expect(r).toEqual({ champion: 101, runnerUp: 102 });
            }
        }
    });

    test('people from the same group do not meet again in the first knockout round', () => {
        for (let groups = 2; groups <= 16; groups++) {
            for (const qualifiers of [1, 2, 3, 4]) {
                const slots = qualifierSlots(groups, qualifiers);
                for (let i = 0; i < slots.length; i += 2) {
                    const [a, b] = [slots[i], slots[i + 1]].map(s => (s && 'source' in s ? s.source.split(':')[0] : null));
                    if (a && b) expect(a, `${groups} groups, ${qualifiers} through`).not.toBe(b);
                }
            }
        }
        // Two through: winner and runner-up of a group only meet in the final
        for (const groups of [2, 4, 8]) {
            const slots = qualifierSlots(groups, 2).map(s => (s && 'source' in s ? s.source : ''));
            for (let g = 1; g <= groups; g++) {
                expect(slots.indexOf(`${g}:1`) < slots.length / 2).not.toBe(slots.indexOf(`${g}:2`) < slots.length / 2);
            }
        }
    });

    test('round robin can be played twice', () => {
        expect(makeDraw('round_robin', ids(5), settings).matches).toHaveLength(10);
        expect(makeDraw('round_robin', ids(5), { ...settings, legs: 2 }).matches).toHaveLength(20);
    });

    test('says why a draw is not possible', () => {
        expect(drawProblem('knockout', 1, settings)).toContain('At least 2');
        expect(drawProblem('groups_knockout', 5, { ...settings, groups: 3 })).toContain('at least 6');
        expect(drawProblem('groups_knockout', 6, { ...settings, groups: 3, qualifiers: 3 })).toContain('cannot go through');
        expect(drawProblem('groups_knockout', 8, settings)).toBeNull();
    });

    test('draw of lots keeps the seeds', () => {
        const out = shuffleUnseeded(ids(10), 4, () => 0);
        expect(out.slice(0, 4)).toEqual(ids(4));
        expect([...out].sort()).toEqual(ids(10).sort());
        expect(out).not.toEqual(ids(10));
    });

    test('names', () => {
        expect(['Round of 16', 'Quarter-finals', 'Semi-finals', 'Final']).toEqual([1, 2, 3, 4].map(r => bracketRoundName(r, 4)));
        expect(sourceLabel('2:1')).toBe('1st of group B');
        expect(sourceLabel(null)).toBeNull();
    });
});

test.describe('Schedule', () => {
    const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

    /** Two events sharing some players, as the page builds them. */
    function twoEvents(): PlanMatch[] {
        const out: PlanMatch[] = [];
        const add = (type: 'knockout' | 'groups_knockout', n: number, offset: number, mins: number) => {
            const d = makeDraw(type, ids(n), settings);
            const idOf = new Map(d.matches.map((m, i) => [m.key, offset + i]));
            for (const m of d.matches) {
                const feeders = d.matches.filter(x => x.next?.key === m.key || x.loser_next?.key === m.key);
                const fromGroups = [m.source_a, m.source_b].filter(Boolean).map(s => Number(s!.split(':')[0]));
                const groupDeps = d.matches.filter(x => x.stage === 'group' && fromGroups.includes(x.group_no!));
                out.push({
                    id: idOf.get(m.key)!, minutes: mins, round: m.round_no,
                    deps: [...feeders, ...groupDeps].map(x => idOf.get(x.key)!),
                    people: [m.a, m.b].filter(Boolean).map(String),
                });
            }
        };
        add('groups_knockout', 10, 1, 45);
        add('knockout', 9, 1000, 30); // the same nine people play both events
        return out;
    }

    for (const courts of [1, 2, 3, 6]) {
        for (const rest of [0, 20]) {
            test(`no clashes with ${courts} court(s) and ${rest} minutes of rest`, () => {
                const matches = twoEvents();
                const days = daysBetween('2026-12-31', '2027-01-02');
                expect(days).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']);
                const plan = planSchedule(matches, { days, start: '08:00', end: '18:00', courts, rest });
                expect(plan.items).toHaveLength(matches.length);
                expect(plan.late).toBe(0);
                const when = new Map(plan.items.map(i => {
                    const at = days.indexOf(i.date) * 1440 + minutes(i.time);
                    expect(minutes(i.time)).toBeGreaterThanOrEqual(480);
                    expect(minutes(i.time)).toBeLessThanOrEqual(1080);
                    return [i.id, { from: at, to: at + matches.find(m => m.id === i.id)!.minutes, court: i.court }];
                }));
                for (const a of matches) {
                    const x = when.get(a.id)!;
                    for (const d of a.deps) expect(when.get(d)!.to + rest).toBeLessThanOrEqual(x.from);
                    for (const b of matches) {
                        if (b.id <= a.id) continue;
                        const y = when.get(b.id)!;
                        const gap = Math.max(y.from - x.to, x.from - y.to);
                        if (x.court === y.court) expect(gap, 'one match per court').toBeGreaterThanOrEqual(0);
                        if (a.people.some(p => b.people.includes(p))) expect(gap, 'nobody plays twice at once').toBeGreaterThanOrEqual(rest);
                    }
                }
            });
        }
    }

    test('reports matches that do not fit', () => {
        const plan = planSchedule(twoEvents(), { days: ['2026-12-31'], start: '16:00', end: '18:00', courts: 1, rest: 0 });
        expect(plan.items).toHaveLength(twoEvents().length);
        expect(plan.late).toBeGreaterThan(10);
    });
});
