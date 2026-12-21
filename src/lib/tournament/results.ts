/** Reading an event's state from its matches: winners, group tables, who goes through, final places. Pure functions only. */
import type { TournamentEvent, TournamentMatch, TournamentPair } from '../../services/tournamentService';
import { bracketRoundName, groupName, sourceLabel } from './draw';
import { normalizeScoring } from './scoring';
import { computeTournamentStandings, StandingRow } from './standings';

export function matchWinner(m: Pick<TournamentMatch, 'status' | 'final_result'>): 'A' | 'B' | null {
    if (m.status !== 'completed') return null;
    if (m.final_result === 'win') return 'A';
    if (m.final_result === 'loss') return 'B';
    return null;
}

export const winnerPairId = (m: TournamentMatch): number | null => {
    const w = matchWinner(m);
    return w === 'A' ? m.pair_a_id : w === 'B' ? m.pair_b_id : null;
};
export const loserPairId = (m: TournamentMatch): number | null => {
    const w = matchWinner(m);
    return w === 'A' ? m.pair_b_id : w === 'B' ? m.pair_a_id : null;
};

export const isBracketMatch = (m: TournamentMatch) => m.stage === 'knockout' || m.stage === 'third_place';

/** Table of a round robin (groupNo null) or of one group. */
export function eventStandings(
    ev: Pick<TournamentEvent, 'id' | 'scoring' | 'points_for_win'>,
    pairs: TournamentPair[],
    matches: TournamentMatch[],
    groupNo: number | null = null
): StandingRow[] {
    const games = matches.filter(m => m.event_id === ev.id && !isBracketMatch(m) && (groupNo === null || m.group_no === groupNo) && m.pair_a_id && m.pair_b_id);
    const playing = new Set(games.flatMap(m => [m.pair_a_id, m.pair_b_id]));
    const inTable = pairs.filter(p => p.event_id === ev.id && (groupNo === null || p.group_no === groupNo) && (playing.has(p.id) || p.status === 'confirmed'));
    return computeTournamentStandings(
        inTable.map(p => ({ id: p.id, seed: p.seed ?? 999 })),
        games.map(m => ({
            pairA: m.pair_a_id!,
            pairB: m.pair_b_id!,
            winner: matchWinner(m),
            sets: m.sets.map(s => ({ a: s.games_side_a, b: s.games_side_b })),
        })),
        normalizeScoring(ev.scoring),
        ev.points_for_win || 1
    );
}

export function eventGroups(eventId: number, matches: TournamentMatch[]): number[] {
    return [...new Set(matches.filter(m => m.event_id === eventId && m.group_no != null).map(m => m.group_no!))].sort((a, b) => a - b);
}

export interface SlotFill {
    match_id: number;
    slot: 'A' | 'B';
    pair_id: number | null;
}

/**
 * Bracket places that come from the groups and are not up to date: filled when
 * a group has finished, emptied when one of its results was removed.
 */
export function pendingQualifiers(ev: TournamentEvent, pairs: TournamentPair[], matches: TournamentMatch[]): SlotFill[] {
    const mine = matches.filter(m => m.event_id === ev.id);
    const placeOf = new Map<string, number | null>();
    for (const g of eventGroups(ev.id, mine)) {
        const done = mine.filter(m => m.group_no === g).every(m => m.status === 'completed');
        eventStandings(ev, pairs, mine, g).forEach(r => placeOf.set(`${g}:${r.rank}`, done ? r.pairId : null));
    }
    const out: SlotFill[] = [];
    for (const m of mine) {
        for (const [slot, source, current] of [['A', m.source_a, m.pair_a_id], ['B', m.source_b, m.pair_b_id]] as const) {
            if (!source) continue;
            const pair_id = placeOf.get(source) ?? null;
            if (pair_id !== (current ?? null)) out.push({ match_id: m.match_id, slot, pair_id });
        }
    }
    return out;
}

export interface EventPlace {
    place: number;
    pair_id: number;
}

/** Final places once every match of the event is played (null before that). */
export function eventPlaces(ev: TournamentEvent, pairs: TournamentPair[], matches: TournamentMatch[]): EventPlace[] | null {
    const mine = matches.filter(m => m.event_id === ev.id);
    if (!mine.length || mine.some(m => m.status !== 'completed')) return null;
    const bracket = mine.filter(m => m.stage === 'knockout');
    if (!bracket.length) {
        return eventStandings(ev, pairs, mine).map(r => ({ place: r.rank, pair_id: r.pairId }));
    }
    const final = bracket.reduce((a, b) => ((b.bracket_round ?? 0) > (a.bracket_round ?? 0) ? b : a));
    const out: (EventPlace | null)[] = [placeOf(1, winnerPairId(final)), placeOf(2, loserPairId(final))];
    const third = mine.find(m => m.stage === 'third_place');
    if (third) out.push(placeOf(3, winnerPairId(third)), placeOf(4, loserPairId(third)));
    else bracket.filter(m => m.next_match_id === final.match_id).forEach(m => out.push(placeOf(3, loserPairId(m))));
    return out.filter((p): p is EventPlace => p !== null);
}
const placeOf = (place: number, pair_id: number | null): EventPlace | null => (pair_id ? { place, pair_id } : null);

/** "Final", "Group B", "Round 2"... */
export function matchStageLabel(m: TournamentMatch, matches: TournamentMatch[]): string {
    if (m.stage === 'third_place') return '3rd place';
    if (m.stage === 'knockout') {
        const total = Math.max(...matches.filter(x => x.event_id === m.event_id && x.stage === 'knockout').map(x => x.bracket_round ?? 1));
        const name = bracketRoundName(m.bracket_round ?? 1, total);
        return name.replace('finals', 'final');
    }
    if (m.group_no != null) return `Group ${groupName(m.group_no)}`;
    return m.round_no ? `Round ${m.round_no}` : '';
}

/** What to show for a side nobody has reached yet: "Winner of match 7", "1st of group B". */
export function sideSource(m: TournamentMatch, side: 'A' | 'B', matches: TournamentMatch[]): string | null {
    const fromGroup = sourceLabel(side === 'A' ? m.source_a : m.source_b);
    if (fromGroup) return fromGroup;
    const w = matches.find(x => x.next_match_id === m.match_id && x.next_slot === side);
    if (w) return `Winner of match ${w.match_no}`;
    const l = matches.find(x => x.loser_next_match_id === m.match_id && x.loser_next_slot === side);
    return l ? `Loser of match ${l.match_no}` : null;
}
