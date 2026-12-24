/** Standings with tie-breakers. Pure functions only (no database access). */
import { tr } from '../i18n';
import { TournamentScoring, isMatchTiebreakSet } from './scoring';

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
                kx.setDiff !== ky.setDiff ? tr('set difference') :
                kx.gameDiff !== ky.gameDiff ? tr('game difference') :
                kx.gamesWon !== ky.gamesWon ? tr('games won') : 'seed';
        }
        ordered.push(...group);
    }
    ordered.forEach((r, i) => { r.rank = i + 1; });
    return ordered;
}
