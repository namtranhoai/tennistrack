// The pairs of a club session (src/pairing.ts); no database needed.
//   node --import tsx test/pairing.test.mjs
import assert from 'node:assert/strict';
import { makeRound } from '../src/pairing.ts';

/** Repeatable random numbers */
const seeded = seed => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const people = (...ratings) => new Map(ratings.map((r, i) => [i + 1, r]));
const everyone = games => games.flatMap(g => [...g.a, ...g.b]);

function evening(players, rounds, options, seed = 1) {
    const random = seeded(seed);
    const out = [];
    for (let i = 0; i < rounds; i++) out.push(makeRound({ players, format: 'doubles', mode: 'balanced', courts: 2, ...options, earlier: out.map(r => r.games) }, random));
    return out;
}

// How many play, for each number of people on two courts
for (const [n, sizes] of [[2, [1]], [3, [1]], [4, [2]], [5, [2]], [6, [2, 1]], [7, [2, 1]], [8, [2, 2]], [11, [2, 2]]]) {
    const { games, resting } = makeRound({ players: people(...new Array(n).fill(1000)), courts: 2, format: 'doubles', mode: 'balanced', earlier: [] });
    assert.deepEqual(games.map(g => g.a.length), sizes, `${n} people`);
    assert.deepEqual([...everyone(games), ...resting].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1));
}
assert.deepEqual(makeRound({ players: people(1, 1, 1, 1, 1), courts: 3, format: 'singles', mode: 'random', earlier: [] }).games.map(g => g.a.length), [1, 1]);

// Balanced: the strongest plays with the weakest
for (let seed = 0; seed < 20; seed++) {
    const [{ games: [g] }] = evening(people(1300, 1200, 1100, 1000), 1, { courts: 1 }, seed);
    assert.deepEqual([g.a, g.b].map(s => [...s].sort().join()).sort(), ['1,4', '2,3']);
}

// Three rounds with four people: every partner once
const partners = evening(people(1100, 1050, 1000, 1000), 3, { courts: 1 }).flatMap(r => r.games.flatMap(g => [g.a, g.b])).map(s => [...s].sort().join());
assert.equal(new Set(partners).size, 6);

// Rests go round: with 10 people and 8 places, everyone rests once in five rounds
for (const mode of ['balanced', 'random']) {
    const rests = evening(people(...new Array(10).fill(1000)), 5, { mode }).flatMap(r => r.resting);
    assert.equal(new Set(rests).size, 10, mode);
}

// Who comes late plays at once, and is not the first to rest after that
const early = evening(people(...new Array(9).fill(1000)), 3, {});
const all = people(...new Array(10).fill(1000));
const fourth = makeRound({ players: all, courts: 2, format: 'doubles', mode: 'balanced', earlier: early.map(r => r.games) }, seeded(5));
assert.ok(everyone(fourth.games).includes(10));
const fifth = makeRound({ players: all, courts: 2, format: 'doubles', mode: 'balanced', earlier: [...early, fourth].map(r => r.games) }, seeded(6));
assert.ok(everyone(fifth.games).includes(10));

// Making a round again gives other pairs
const [first] = evening(people(1300, 1200, 1100, 1000), 1, { courts: 1 });
const again = makeRound({ players: people(1300, 1200, 1100, 1000), courts: 1, format: 'doubles', mode: 'balanced', earlier: [], avoid: first.games }, seeded(2));
assert.notEqual([...again.games[0].a].sort().join(), [...first.games[0].a].sort().join());
assert.notEqual([...again.games[0].b].sort().join(), [...first.games[0].a].sort().join());

// A full club night stays quick
const start = performance.now();
evening(people(...Array.from({ length: 80 }, (_, i) => 900 + i * 6)), 3, { courts: 20 });
const ms = performance.now() - start;
assert.ok(ms < 5000, `80 people took ${ms} ms`);
console.log(`all pairing checks passed (80 people, 3 rounds: ${Math.round(ms)} ms)`);
