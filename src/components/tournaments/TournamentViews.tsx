import { ReactNode, useMemo } from 'react';
import { Coffee, Pencil, Trophy } from 'lucide-react';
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

/** "Wed, 9 Dec 2026" from "2026-12-09" (no timezone shift). */
export function formatEventDate(date: string | null | undefined): string {
    if (!date) return '';
    const [y, m, d] = date.split('-').map(Number);
    if (!y || !m || !d) return date;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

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

/** Matches that should be on court next: the earliest unfinished time slot. */
export function upNextIds(matches: TournamentMatch[]): Set<number> {
    const open = matches.filter(m => m.status !== 'completed');
    if (open.length === 0) return new Set();
    const first = open.reduce((a, b) => ((a.match_no ?? 0) <= (b.match_no ?? 0) ? a : b));
    const same = open.filter(m =>
        m.round_no === first.round_no && (first.scheduled_time ? m.scheduled_time === first.scheduled_time : m.match_id === first.match_id)
    );
    return new Set(same.map(m => m.match_id));
}

/** Short "on court now / next" summary for the top of a tournament page. */
export function UpNextCard({ bundle, onMatchClick }: { bundle: TournamentBundle; onMatchClick?: (m: TournamentMatch) => void }) {
    const ids = upNextIds(bundle.matches);
    if (ids.size === 0) return null;
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const list = bundle.matches.filter(m => ids.has(m.match_id));
    const time = timeLabel(list[0]?.scheduled_time);
    return (
        <div className="rounded-xl bg-[#132d24] p-4 text-white shadow-md">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#a3cf08]">
                Up next{time ? ` · ${time}` : ''}
            </p>
            <div className="mt-2 space-y-2">
                {list.map(m => (
                    <button
                        key={m.match_id}
                        type="button"
                        disabled={!onMatchClick}
                        onClick={() => onMatchClick?.(m)}
                        className="block w-full rounded-lg bg-white/10 p-3 text-left disabled:cursor-default enabled:active:bg-white/20"
                    >
                        <p className="text-xs text-white/70">
                            Match {m.match_no}{m.court ? ` · Court ${m.court}` : ''}
                        </p>
                        <p className="mt-1 text-[15px] font-medium leading-snug">{pairLabel(pairById.get(m.pair_a_id ?? -1))}</p>
                        <p className="text-xs text-white/60">vs</p>
                        <p className="text-[15px] font-medium leading-snug">{pairLabel(pairById.get(m.pair_b_id ?? -1))}</p>
                    </button>
                ))}
            </div>
        </div>
    );
}

function SideRow({
    pair,
    games,
    won,
    lost,
}: {
    pair: TournamentPair | undefined;
    games: number[];
    won: boolean;
    lost: boolean;
}) {
    return (
        <div className="flex items-center gap-2">
            <span className={cn('flex-1 min-w-0 text-[15px] leading-snug', won && 'font-semibold text-gray-900', lost && 'text-gray-500')}>
                <PairName pair={pair} />
            </span>
            {won && <Trophy className="h-4 w-4 shrink-0 text-[#7fa106]" aria-label="Winner" />}
            {games.map((g, i) => (
                <span
                    key={i}
                    className={cn(
                        'w-7 shrink-0 rounded text-center text-base font-bold tabular-nums',
                        won ? 'bg-[#132d24] text-white' : 'bg-gray-100 text-gray-600'
                    )}
                >
                    {g}
                </span>
            ))}
        </div>
    );
}

export function ScheduleList({ bundle, renderBelow, renderActions, onMatchClick }: ScheduleListProps) {
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const rounds = new Map<number, TournamentMatch[]>();
    bundle.matches.forEach(m => {
        const r = m.round_no ?? 0;
        rounds.set(r, [...(rounds.get(r) || []), m]);
    });
    const next = upNextIds(bundle.matches);

    return (
        <div className="space-y-6">
            {[...rounds.keys()].sort((a, b) => a - b).map(round => {
                const list = rounds.get(round)!;
                const playing = new Set(list.flatMap(m => [m.pair_a_id, m.pair_b_id]));
                const resting = bundle.pairs.filter(p => !playing.has(p.id));
                const finished = list.every(m => m.status === 'completed');
                return (
                    <section key={round} className="space-y-2 break-inside-avoid">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                            <h3 className="text-base font-semibold">{round ? `Round ${round}` : 'Unassigned'}</h3>
                            {finished && <span className="text-xs font-medium text-green-700">Done</span>}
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
                                const isNext = next.has(m.match_id);
                                const gamesA = m.sets.map(s => s.games_side_a);
                                const gamesB = m.sets.map(s => s.games_side_b);
                                const clickable = !!onMatchClick;
                                return (
                                    <div
                                        key={m.match_id}
                                        id={`match-${m.match_id}`}
                                        className={cn(
                                            'rounded-xl border bg-white overflow-hidden scroll-mt-32',
                                            isNext && 'border-[#a3cf08] ring-2 ring-[#a3cf08]/40'
                                        )}
                                    >
                                        <div
                                            role={clickable ? 'button' : undefined}
                                            tabIndex={clickable ? 0 : undefined}
                                            className={cn('p-3 space-y-2', clickable && 'cursor-pointer active:bg-gray-50 sm:hover:bg-gray-50')}
                                            onClick={clickable ? () => onMatchClick!(m) : undefined}
                                            onKeyDown={clickable ? e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onMatchClick!(m)) : undefined}
                                        >
                                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                                <span className="font-semibold text-gray-700">Match {m.match_no}</span>
                                                {timeLabel(m.scheduled_time) && <span>· {timeLabel(m.scheduled_time)}</span>}
                                                {m.court && <span>· Court {m.court}</span>}
                                                <span className="ml-auto flex items-center gap-2">
                                                    {isNext && (
                                                        <span className="rounded-full bg-[#a3cf08] px-2 py-0.5 text-[11px] font-semibold text-[#132d24]">Up next</span>
                                                    )}
                                                    {m.status === 'in_progress' && (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
                                                            <span className="h-1.5 w-1.5 rounded-full bg-green-600 animate-pulse" /> Playing
                                                        </span>
                                                    )}
                                                    {m.status === 'completed' && !m.sets.length && m.score_line && (
                                                        <span className="font-mono font-semibold text-gray-800">{m.score_line}</span>
                                                    )}
                                                    {clickable && m.status !== 'completed' && (
                                                        <span className="inline-flex items-center gap-0.5 font-medium text-[#132d24]">
                                                            <Pencil className="h-3.5 w-3.5" /> Score
                                                        </span>
                                                    )}
                                                    {renderActions?.(m)}
                                                </span>
                                            </div>
                                            <SideRow pair={pairById.get(m.pair_a_id ?? -1)} games={gamesA} won={winner === 'A'} lost={winner === 'B'} />
                                            <SideRow pair={pairById.get(m.pair_b_id ?? -1)} games={gamesB} won={winner === 'B'} lost={winner === 'A'} />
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
                            <th className="pl-3 pr-1 py-2 text-left">#</th>
                            <th className="px-2 py-2 text-left">Pair</th>
                            <th className="px-2 py-2 text-center" title="Played">P</th>
                            <th className="px-2 py-2 text-center" title="Won">W</th>
                            <th className="px-2 py-2 text-center" title="Lost">L</th>
                            <th className="hidden sm:table-cell px-2 py-2 text-center" title="Sets won-lost">Sets</th>
                            <th className="hidden sm:table-cell px-2 py-2 text-center" title="Games won-lost">Games</th>
                            <th className="px-2 py-2 text-center" title="Game difference">+/-</th>
                            <th className="px-3 py-2 text-center font-semibold" title="Points">Pts</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {standings.map(r => {
                            const diff = r.gamesWon - r.gamesLost;
                            return (
                                <tr key={r.pairId} className={cn(anyPlayed && r.rank === 1 && 'bg-[#a3cf08]/10')}>
                                    <td className="pl-3 pr-1 py-2.5 font-semibold">
                                        {anyPlayed && r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank}
                                    </td>
                                    <td className="px-2 py-2.5 leading-snug">
                                        <PairName pair={pairById.get(r.pairId)} />
                                        {r.tiebreakNote && anyPlayed && (
                                            <span className="block sm:inline sm:ml-2 text-[10px] uppercase tracking-wide text-muted-foreground" title="Ahead of the next pair on equal points by">
                                                ↓ {r.tiebreakNote}
                                            </span>
                                        )}
                                    </td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.played}</td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.won}</td>
                                    <td className="px-2 py-2 text-center tabular-nums">{r.lost}</td>
                                    <td className="hidden sm:table-cell px-2 py-2 text-center tabular-nums">{r.setsWon}-{r.setsLost}</td>
                                    <td className="hidden sm:table-cell px-2 py-2 text-center tabular-nums">{r.gamesWon}-{r.gamesLost}</td>
                                    <td className={cn('px-2 py-2 text-center tabular-nums', diff > 0 && 'text-green-700', diff < 0 && 'text-red-600')}>
                                        {diff > 0 ? `+${diff}` : diff}
                                    </td>
                                    <td className="px-3 py-2 text-center text-base font-bold tabular-nums">{r.points}</td>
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
