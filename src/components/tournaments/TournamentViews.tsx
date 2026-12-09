import { ReactNode, useMemo } from 'react';
import { Coffee } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
    computeTournamentStandings,
    formatSets,
    normalizeScoring,
    pairLabel,
    StandingRow,
    timeLabel,
} from '@/lib/tournament';
import type { TournamentBundle, TournamentMatch, TournamentPair } from '@/services/tournamentService';

export const STATUS_LABEL: Record<string, string> = {
    scheduled: 'Upcoming',
    in_progress: 'In progress',
    completed: 'Finished',
};

export function publicUrl(token: string) {
    return `${window.location.origin}/t/${token}`;
}

export function matchWinner(m: TournamentMatch): 'A' | 'B' | null {
    if (m.status !== 'completed') return null;
    if (m.final_result === 'win') return 'A';
    if (m.final_result === 'loss') return 'B';
    return null;
}

export function matchScore(m: TournamentMatch): string {
    if (m.sets.length > 0) {
        return formatSets(m.sets.map(s => ({ a: s.games_side_a, b: s.games_side_b, tiebreak: s.tiebreak_score })));
    }
    return m.score_line || '';
}

export function useStandings(bundle: TournamentBundle | null | undefined): StandingRow[] {
    return useMemo(() => {
        if (!bundle) return [];
        const scoring = normalizeScoring(bundle.tournament.scoring);
        return computeTournamentStandings(
            bundle.pairs,
            bundle.matches
                .filter(m => m.pair_a_id && m.pair_b_id)
                .map(m => ({
                    pairA: m.pair_a_id!,
                    pairB: m.pair_b_id!,
                    winner: matchWinner(m),
                    sets: m.sets.map(s => ({ a: s.games_side_a, b: s.games_side_b })),
                })),
            scoring,
            bundle.tournament.points_for_win || 1
        );
    }, [bundle]);
}

export function PairName({ pair, className }: { pair: TournamentPair | undefined; className?: string }) {
    if (!pair) return <span className={cn('text-muted-foreground', className)}>TBD</span>;
    return (
        <span className={className}>
            <span className="text-xs text-muted-foreground mr-1">#{pair.seed}</span>
            {pairLabel(pair)}
        </span>
    );
}

interface ScheduleListProps {
    bundle: TournamentBundle;
    /** Extra content under a match (e.g. the score editor) */
    renderBelow?: (m: TournamentMatch) => ReactNode;
    /** Buttons on the right of a match */
    renderActions?: (m: TournamentMatch) => ReactNode;
    onMatchClick?: (m: TournamentMatch) => void;
}

export function ScheduleList({ bundle, renderBelow, renderActions, onMatchClick }: ScheduleListProps) {
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const rounds = new Map<number, TournamentMatch[]>();
    bundle.matches.forEach(m => {
        const r = m.round_no ?? 0;
        rounds.set(r, [...(rounds.get(r) || []), m]);
    });

    return (
        <div className="space-y-6">
            {[...rounds.keys()].sort((a, b) => a - b).map(round => {
                const list = rounds.get(round)!;
                const playing = new Set(list.flatMap(m => [m.pair_a_id, m.pair_b_id]));
                const resting = bundle.pairs.filter(p => !playing.has(p.id));
                return (
                    <section key={round} className="space-y-2 break-inside-avoid">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                            <h3 className="text-base font-semibold">{round ? `Round ${round}` : 'Unassigned'}</h3>
                            {resting.length > 0 && (
                                <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                                    <Coffee className="h-3.5 w-3.5" />
                                    Resting: {resting.map(p => `#${p.seed}`).join(', ')}
                                </span>
                            )}
                        </div>
                        <div className="space-y-2">
                            {list.map(m => {
                                const winner = matchWinner(m);
                                const score = matchScore(m);
                                return (
                                    <div key={m.match_id} className="rounded-lg border bg-white">
                                        <div
                                            className={cn(
                                                'flex flex-col gap-2 p-3 sm:flex-row sm:items-center',
                                                onMatchClick && 'cursor-pointer hover:bg-gray-50'
                                            )}
                                            onClick={onMatchClick ? () => onMatchClick(m) : undefined}
                                        >
                                            <div className="w-28 shrink-0 text-xs text-muted-foreground">
                                                <div className="font-medium text-gray-700">Match {m.match_no}</div>
                                                <div>
                                                    {timeLabel(m.scheduled_time) || 'Time TBD'}
                                                    {m.court ? ` · Court ${m.court}` : ''}
                                                </div>
                                            </div>
                                            <div className="flex-1 min-w-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                                                <PairName
                                                    pair={pairById.get(m.pair_a_id ?? -1)}
                                                    className={cn('truncate', winner === 'A' && 'font-semibold text-green-700', winner === 'B' && 'text-gray-500')}
                                                />
                                                <span className="text-xs text-muted-foreground">vs</span>
                                                <PairName
                                                    pair={pairById.get(m.pair_b_id ?? -1)}
                                                    className={cn('truncate text-right sm:text-left', winner === 'B' && 'font-semibold text-green-700', winner === 'A' && 'text-gray-500')}
                                                />
                                            </div>
                                            <div className="flex items-center gap-2 sm:w-44 sm:justify-end">
                                                {score ? (
                                                    <span className="font-mono text-sm font-semibold tabular-nums">{score}</span>
                                                ) : (
                                                    <span className="text-xs text-muted-foreground">{m.status === 'in_progress' ? 'Playing' : 'Not played'}</span>
                                                )}
                                                {renderActions?.(m)}
                                            </div>
                                        </div>
                                        {renderBelow?.(m)}
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

export function StandingsTable({ bundle, standings }: { bundle: TournamentBundle; standings: StandingRow[] }) {
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const anyPlayed = standings.some(r => r.played > 0);
    return (
        <div className="space-y-2">
            <div className="overflow-x-auto rounded-lg border bg-white">
                <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-xs text-muted-foreground">
                        <tr>
                            <th className="px-3 py-2 text-left">#</th>
                            <th className="px-3 py-2 text-left">Pair</th>
                            <th className="px-2 py-2 text-center" title="Played">P</th>
                            <th className="px-2 py-2 text-center" title="Won">W</th>
                            <th className="px-2 py-2 text-center" title="Lost">L</th>
                            <th className="px-2 py-2 text-center" title="Sets won-lost">Sets</th>
                            <th className="px-2 py-2 text-center" title="Games won-lost">Games</th>
                            <th className="px-2 py-2 text-center" title="Game difference">+/-</th>
                            <th className="px-3 py-2 text-center font-semibold" title="Points">Pts</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {standings.map(r => {
                            const diff = r.gamesWon - r.gamesLost;
                            return (
                                <tr key={r.pairId} className={cn(anyPlayed && r.rank === 1 && 'bg-[#a3cf08]/10')}>
                                    <td className="px-3 py-2 font-semibold">{r.rank}</td>
                                    <td className="px-3 py-2">
                                        <PairName pair={pairById.get(r.pairId)} />
                                        {r.tiebreakNote && anyPlayed && (
                                            <span className="ml-2 text-[10px] uppercase tracking-wide text-muted-foreground" title="Ahead of the next pair on equal points by">
                                                ↓ {r.tiebreakNote}
                                            </span>
                                        )}
                                    </td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.played}</td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.won}</td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.lost}</td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.setsWon}-{r.setsLost}</td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.gamesWon}-{r.gamesLost}</td>
                                    <td className={cn('px-2 py-2 text-center tabular-nums', diff > 0 && 'text-green-700', diff < 0 && 'text-red-600')}>
                                        {diff > 0 ? `+${diff}` : diff}
                                    </td>
                                    <td className="px-3 py-2 text-center font-bold tabular-nums">{r.points}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <p className="text-xs text-muted-foreground">
                Ranking: points, then head-to-head between the tied pairs, set difference, game difference, games won, then pair number.
            </p>
        </div>
    );
}

/** Plain-text version for chat apps (same layout as a hand-written schedule). */
export function tournamentAsText(bundle: TournamentBundle, standings: StandingRow[]): string {
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const lines: string[] = [];
    const t = bundle.tournament;
    lines.push(t.name.toUpperCase());
    lines.push([t.event_date, t.location].filter(Boolean).join(' · '));
    lines.push('');
    lines.push('PAIRS');
    bundle.pairs.forEach(p => lines.push(`${p.seed}. ${pairLabel(p)}`));

    const rounds = new Map<number, TournamentMatch[]>();
    bundle.matches.forEach(m => rounds.set(m.round_no ?? 0, [...(rounds.get(m.round_no ?? 0) || []), m]));
    for (const round of [...rounds.keys()].sort((a, b) => a - b)) {
        const list = rounds.get(round)!;
        const playing = new Set(list.flatMap(m => [m.pair_a_id, m.pair_b_id]));
        const resting = bundle.pairs.filter(p => !playing.has(p.id));
        lines.push('');
        lines.push(`ROUND ${round}${resting.length ? ` — pair ${resting.map(p => p.seed).join(', ')} rests` : ''}`);
        for (const m of list) {
            const time = timeLabel(m.scheduled_time);
            lines.push(`- Match ${m.match_no}${time ? ` | ${time}` : ''}${m.court ? ` | Court ${m.court}` : ''}`);
            lines.push(`  ${pairLabel(pairById.get(m.pair_a_id ?? -1))} — ${pairLabel(pairById.get(m.pair_b_id ?? -1))}`);
            lines.push(`  Score: ${matchScore(m) || '____'}`);
        }
    }
    if (standings.some(r => r.played > 0)) {
        lines.push('');
        lines.push('STANDINGS');
        standings.forEach(r => {
            const p = pairById.get(r.pairId);
            const diff = r.gamesWon - r.gamesLost;
            lines.push(`${r.rank}. ${pairLabel(p)} — ${r.won}W ${r.lost}L, games ${r.gamesWon}-${r.gamesLost} (${diff > 0 ? '+' : ''}${diff}), ${r.points} pts`);
        });
    }
    return lines.join('\n');
}
