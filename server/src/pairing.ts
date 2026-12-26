/**
 * Makes one round of games for a club session. Pure: no database.
 *
 *  - Everyone plays who fits on the courts. In doubles, two people left over play
 *    singles if there is a free court.
 *  - Who rested or arrived longest ago rests first, so rests go round.
 *  - 'balanced': both sides of a game are about equally strong (Elo).
 *    'random': strength is ignored.
 *  - Both avoid the same partners, opponents and singles players as in earlier rounds.
 */
export interface Game {
    court: number;
    a: number[];
    b: number[];
}

export interface PairingInput {
    /** player id -> rating */
    players: Map<number, number>;
    courts: number;
    format: 'singles' | 'doubles';
    mode: 'balanced' | 'random';
    /** Games of each earlier round, oldest first */
    earlier: Game[][];
    /** Games to stay away from that do not count as played (the round being replaced) */
    avoid?: Game[];
}

/** Costs, in rating points of difference between the two sides */
const SAME_PARTNER = 150;
const SAME_OPPONENT = 40;
const SINGLES_AGAIN = 100;
/** Per point between the strongest and weakest player on a court */
const SPREAD = 0.15;

const pairKey = (x: number, y: number) => (x < y ? `${x}-${y}` : `${y}-${x}`);
const average = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length;

export function makeRound({ players, courts, format, mode, earlier, avoid = [] }: PairingInput, random: () => number = Math.random): { games: Game[]; resting: number[] } {
    const shuffle = <T>(list: T[]): T[] => {
        const out = [...list];
        for (let i = out.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
    };

    // How many people on each side of each game
    const sizes: number[] = [];
    let left = players.size;
    while (sizes.length < courts && left >= 2) {
        const size = format === 'doubles' && left >= 4 ? 2 : 1;
        sizes.push(size);
        left -= size * 2;
        if (format === 'doubles' && size === 1) break;
    }

    // The last round each person did not play in; 0 = played in all of them
    const lastIdle = (id: number) => Math.max(0, ...earlier.map((games, i) => (games.some(g => g.a.includes(id) || g.b.includes(id)) ? 0 : i + 1)));
    const order = shuffle([...players.keys()]).map(id => ({ id, idle: lastIdle(id) })).sort((x, y) => y.idle - x.idle).map(p => p.id);
    const playing = order.slice(0, players.size - left);
    const resting = order.slice(players.size - left);

    const partners = new Map<string, number>();
    const opponents = new Map<string, number>();
    const singles = new Map<number, number>();
    const add = <K>(map: Map<K, number>, key: K) => map.set(key, (map.get(key) ?? 0) + 1);
    for (const g of [...earlier.flat(), ...avoid]) {
        for (const side of [g.a, g.b]) if (side.length === 2) add(partners, pairKey(side[0], side[1]));
        for (const x of g.a) for (const y of g.b) add(opponents, pairKey(x, y));
        if (g.a.length === 1) [...g.a, ...g.b].forEach(id => add(singles, id));
    }

    const starts = sizes.map((_, i) => sizes.slice(0, i).reduce((sum, n) => sum + n * 2, 0));
    const sidesOf = (seats: number[], game: number) => {
        const from = starts[game];
        const size = sizes[game];
        return { a: seats.slice(from, from + size), b: seats.slice(from + size, from + size * 2) };
    };
    const cost = (seats: number[], game: number) => {
        const { a, b } = sidesOf(seats, game);
        let sum = 0;
        for (const side of [a, b]) if (side.length === 2) sum += SAME_PARTNER * (partners.get(pairKey(side[0], side[1])) ?? 0) ** 2;
        for (const x of a) for (const y of b) sum += SAME_OPPONENT * (opponents.get(pairKey(x, y)) ?? 0) ** 2;
        if (format === 'doubles' && a.length === 1) sum += SINGLES_AGAIN * ((singles.get(a[0]) ?? 0) + (singles.get(b[0]) ?? 0));
        if (mode === 'balanced') {
            const [ra, rb] = [a, b].map(side => side.map(id => players.get(id)!));
            sum += Math.abs(average(ra) - average(rb)) + SPREAD * (Math.max(...ra, ...rb) - Math.min(...ra, ...rb));
        }
        return sum;
    };
    const gameAt = sizes.flatMap((size, game) => new Array<number>(size * 2).fill(game));

    // From several random seatings, swap two people for as long as that helps; keep the best
    let best = playing;
    let bestCost = Infinity;
    for (let attempt = 0; attempt < (playing.length > 24 ? 6 : 25); attempt++) {
        const seats = shuffle(playing);
        for (let improved = true; improved;) {
            improved = false;
            for (let i = 0; i < seats.length; i++) {
                for (let j = i + 1; j < seats.length; j++) {
                    const [gi, gj] = [gameAt[i], gameAt[j]];
                    const now = () => cost(seats, gi) + (gi === gj ? 0 : cost(seats, gj));
                    const before = now();
                    [seats[i], seats[j]] = [seats[j], seats[i]];
                    if (now() < before - 1e-6) improved = true;
                    else [seats[i], seats[j]] = [seats[j], seats[i]];
                }
            }
        }
        const total = sizes.reduce((sum, _, game) => sum + cost(seats, game), 0);
        if (total < bestCost) [best, bestCost] = [seats, total];
    }

    return { games: sizes.map((_, game) => ({ court: game + 1, ...sidesOf(best, game) })), resting };
}
