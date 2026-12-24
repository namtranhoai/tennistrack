import { dateLocale, tr } from '@/lib/i18n';
import { ReactNode, useMemo, useState } from 'react';
import { Coffee, Pencil, Search, Trophy } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
    bracketRoundName,
    eventGroups,
    eventStandings,
    formatSets,
    groupName,
    matchStageLabel,
    matchWinner,
    normalizeDrawSettings,
    pairLabel,
    sideSource,
    StandingRow,
    timeLabel,
} from '@/lib/tournament';
import type { TournamentBundle, TournamentEvent, TournamentMatch, TournamentPair } from '@/services/tournamentService';

export const STATUS_LABEL: Record<string, string> = {
    scheduled: tr('Upcoming'),
    in_progress: tr('In progress'),
    completed: tr('Finished'),
};

/** "Wed, 9 Dec 2026" from "2026-12-09" (no timezone shift). */
export function formatEventDate(date: string | null | undefined): string {
    if (!date) return '';
    const [y, m, d] = date.split('-').map(Number);
    if (!y || !m || !d) return date;
    return new Date(y, m - 1, d).toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** One day, or "Sat, 9 Jan 2027 – Sun, 10 Jan 2027". */
export function formatEventDates(t: { event_date: string; end_date?: string | null }): string {
    return t.end_date && t.end_date > t.event_date ? `${formatEventDate(t.event_date)} – ${formatEventDate(t.end_date)}` : formatEventDate(t.event_date);
}

export function publicUrl(token: string) {
    return `${window.location.origin}/t/${token}`;
}

export function matchScore(m: TournamentMatch): string {
    if (m.result_type === 'walkover') return 'W/O';
    if (m.sets.length > 0) {
        const score = formatSets(m.sets.map(s => ({ a: s.games_side_a, b: s.games_side_b, tiebreak: s.tiebreak_score })));
        return m.result_type === 'retired' ? tr('{score} ret.', { score }) : score;
    }
    return m.score_line || '';
}

/** Entries that take (or took) part: confirmed ones, and people who left after the draw. */
export function drawnPairs(bundle: TournamentBundle, eventId: number): TournamentPair[] {
    const used = new Set(bundle.matches.flatMap(m => [m.pair_a_id, m.pair_b_id]));
    return bundle.pairs.filter(p => p.event_id === eventId && (p.status === 'confirmed' || used.has(p.id)));
}

export function PairName({ pair, className, placeholder }: { pair: TournamentPair | undefined; className?: string; placeholder?: string | null }) {
    if (!pair) return <span className={cn('italic text-muted-foreground', className)}>{placeholder || tr('TBD')}</span>;
    return (
        <span className={className}>
            {pair.seed != null && <span className="text-xs text-muted-foreground mr-1">#{pair.seed}</span>}
            {pairLabel(pair)}
            {pair.status === 'withdrawn' && <span className="ml-1 text-xs text-red-600">{tr('(withdrawn)')}</span>}
        </span>
    );
}

// ---------------------------------------------------------------------
// Now / next
// ---------------------------------------------------------------------
export const bothKnown = (m: TournamentMatch) => m.pair_a_id != null && m.pair_b_id != null;

/** Matches that should be on court next: the earliest unfinished time slot with both sides known. */
export function upNextIds(matches: TournamentMatch[]): Set<number> {
    const open = matches.filter(m => m.status === 'scheduled' && bothKnown(m));
    if (open.length === 0) return new Set();
    const first = open.reduce((a, b) => ((a.match_no ?? 0) <= (b.match_no ?? 0) ? a : b));
    const same = open.filter(m =>
        first.scheduled_time ? m.scheduled_time === first.scheduled_time && m.match_date === first.match_date : m.match_id === first.match_id
    );
    return new Set(same.map(m => m.match_id));
}

/** "On court" and "up next" summary for the top of a tournament page. */
export function UpNextCard({ bundle, onMatchClick }: { bundle: TournamentBundle; onMatchClick?: (m: TournamentMatch) => void }) {
    const ids = upNextIds(bundle.matches);
    const playing = bundle.matches.filter(m => m.status === 'in_progress');
    if (ids.size === 0 && playing.length === 0) return null;
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const next = bundle.matches.filter(m => ids.has(m.match_id));
    const time = timeLabel(next[0]?.scheduled_time);
    const section = (title: string, list: TournamentMatch[]) =>
        list.length > 0 && (
            <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#a3cf08]">{title}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {list.map(m => (
                        <button
                            key={m.match_id}
                            type="button"
                            disabled={!onMatchClick}
                            onClick={() => onMatchClick?.(m)}
                            className="block w-full rounded-lg bg-white/10 p-3 text-left disabled:cursor-default enabled:active:bg-white/20"
                        >
                            <p className="text-xs text-white/70">
                                {[tr('Match {match_no}', { match_no: m.match_no }), m.court && tr('Court {court}', { court: m.court }), bundle.events.length > 1 && eventOf(bundle, m)?.name].filter(Boolean).join(' · ')}
                            </p>
                            <p className="mt-1 text-[15px] font-medium leading-snug">{pairLabel(pairById.get(m.pair_a_id ?? -1))}</p>
                            <p className="text-xs text-white/60">{tr('vs')}</p>
                            <p className="text-[15px] font-medium leading-snug">{pairLabel(pairById.get(m.pair_b_id ?? -1))}</p>
                        </button>
                    ))}
                </div>
            </div>
        );
    return (
        <div className="space-y-4 rounded-xl bg-[#132d24] p-4 text-white shadow-md">
            {section(tr('On court now'), playing)}
            {section(tr('Up next{x}', { x: time ? ` · ${time}` : '' }), next)}
        </div>
    );
}

export function eventOf(bundle: TournamentBundle, m: TournamentMatch): TournamentEvent | undefined {
    return bundle.events.find(e => e.id === m.event_id);
}

// ---------------------------------------------------------------------
// Match card
// ---------------------------------------------------------------------
function SideRow({
    pair,
    games,
    won,
    lost,
    placeholder,
}: {
    pair: TournamentPair | undefined;
    games: number[];
    won: boolean;
    lost: boolean;
    placeholder?: string | null;
}) {
    return (
        <div className="flex items-center gap-2">
            <span className={cn('flex-1 min-w-0 text-[15px] leading-snug', won && 'font-semibold text-gray-900', lost && 'text-gray-500')}>
                <PairName pair={pair} placeholder={placeholder} />
            </span>
            {won && <Trophy className="h-4 w-4 shrink-0 text-[#7fa106]" aria-label={tr('Winner')} />}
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

export function MatchCard({
    bundle,
    match: m,
    isNext,
    onClick,
    actions,
    below,
}: {
    bundle: TournamentBundle;
    match: TournamentMatch;
    isNext?: boolean;
    onClick?: () => void;
    actions?: ReactNode;
    below?: ReactNode;
}) {
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const winner = matchWinner(m);
    const multi = bundle.events.length > 1;
    const stage = m.stage && (multi || m.stage !== 'group' || m.group_no != null) ? matchStageLabel(m, bundle.matches) : null;
    const meta = [
        timeLabel(m.scheduled_time),
        m.court && tr('Court {court}', { court: m.court }),
        multi && eventOf(bundle, m)?.name,
        stage,
    ].filter(Boolean) as string[];
    return (
        <div
            id={`match-${m.match_id}`}
            data-testid={`match-${m.match_no}`}
            className={cn('rounded-xl border bg-white overflow-hidden scroll-mt-32', isNext && 'border-[#a3cf08] ring-2 ring-[#a3cf08]/40')}
        >
            <div
                role={onClick ? 'button' : undefined}
                tabIndex={onClick ? 0 : undefined}
                className={cn('p-3 space-y-2', onClick && 'cursor-pointer active:bg-gray-50 sm:hover:bg-gray-50')}
                onClick={onClick}
                onKeyDown={onClick ? e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick()) : undefined}
            >
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0">
                        <span className="font-semibold text-gray-700">{tr('Match {match_no}', { match_no: m.match_no })}</span>
                        {meta.map((x, i) => <span key={i}> · {x}</span>)}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-2">
                        {isNext && <span className="rounded-full bg-[#a3cf08] px-2 py-0.5 text-[11px] font-semibold text-[#132d24]">{tr('Up next')}</span>}
                        {m.status === 'in_progress' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
                                <span className="h-1.5 w-1.5 rounded-full bg-green-600 animate-pulse" /> {tr('Playing')}
                            </span>
                        )}
                        {m.result_type === 'walkover' && <span className="font-semibold text-gray-800">{tr('Walkover')}</span>}
                        {m.result_type === 'retired' && <span className="font-semibold text-gray-800">{tr('Retired')}</span>}
                        {m.status === 'completed' && m.result_type === 'normal' && !m.sets.length && m.score_line && (
                            <span className="font-mono font-semibold text-gray-800">{m.score_line}</span>
                        )}
                        {onClick && m.status !== 'completed' && (
                            <span className="inline-flex items-center gap-0.5 font-medium text-[#132d24]">
                                <Pencil className="h-3.5 w-3.5" /> {bothKnown(m) ? tr('Score') : tr('Time')}
                            </span>
                        )}
                        {actions}
                    </span>
                </div>
                <SideRow pair={pairById.get(m.pair_a_id ?? -1)} games={m.sets.map(s => s.games_side_a)} won={winner === 'A'} lost={winner === 'B'} placeholder={sideSource(m, 'A', bundle.matches)} />
                <SideRow pair={pairById.get(m.pair_b_id ?? -1)} games={m.sets.map(s => s.games_side_b)} won={winner === 'B'} lost={winner === 'A'} placeholder={sideSource(m, 'B', bundle.matches)} />
            </div>
            {below}
        </div>
    );
}

// ---------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------
interface ScheduleListProps {
    bundle: TournamentBundle;
    /** Extra content under a match (e.g. the score editor) */
    renderBelow?: (m: TournamentMatch) => ReactNode;
    onMatchClick?: (m: TournamentMatch) => void;
}

/** One event played as a plain round robin reads best round by round; anything else by day and time. */
const isPlainRoundRobin = (bundle: TournamentBundle) =>
    bundle.events.length <= 1 && bundle.matches.every(m => (m.stage ?? 'group') === 'group' && m.group_no == null) &&
    new Set(bundle.matches.map(m => m.match_date)).size <= 1;

export function ScheduleList({ bundle, renderBelow, onMatchClick }: ScheduleListProps) {
    const [eventId, setEventId] = useState<number | null>(null);
    const [search, setSearch] = useState('');
    const next = upNextIds(bundle.matches);
    const pairById = useMemo(() => new Map(bundle.pairs.map(p => [p.id, p])), [bundle.pairs]);
    const byRound = isPlainRoundRobin(bundle);

    const term = search.trim().toLowerCase();
    const matches = bundle.matches.filter(m => {
        if (eventId && m.event_id !== eventId) return false;
        if (!term) return true;
        return [m.pair_a_id, m.pair_b_id].some(id => id && pairLabel(pairById.get(id)).toLowerCase().includes(term));
    });

    const sections = new Map<string, TournamentMatch[]>();
    matches.forEach(m => {
        const key = byRound ? m.round_no ? tr('Round {round_no}', { round_no: m.round_no }) : tr('Unassigned') : m.scheduled_time ? `${m.match_date}` : tr('No time yet');
        sections.set(key, [...(sections.get(key) || []), m]);
    });
    const manyDays = new Set(bundle.matches.map(m => m.match_date)).size > 1;

    if (!bundle.matches.length) {
        return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('The schedule appears here once the draw is made.')}</p>;
    }
    return (
        <div className="space-y-6">
            {(bundle.events.length > 1 || bundle.matches.length > 12) && (
                <div className="space-y-2 print:hidden">
                    {bundle.matches.length > 12 && (
                        <div className="relative">
                            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                            <Input className="pl-9" placeholder={tr('Find a player')} aria-label={tr('Find a player')} value={search} onChange={e => setSearch(e.target.value)} />
                        </div>
                    )}
                    {bundle.events.length > 1 && <EventChips events={bundle.events} value={eventId} onChange={setEventId} all />}
                </div>
            )}
            {matches.length === 0 && <p className="text-sm text-muted-foreground">{tr('No matches found.')}</p>}
            {[...sections.keys()].map(key => {
                const list = sections.get(key)!;
                const playing = new Set(list.flatMap(m => [m.pair_a_id, m.pair_b_id]));
                const resting = byRound && !term ? bundle.pairs.filter(p => p.status === 'confirmed' && !playing.has(p.id)) : [];
                const finished = list.every(m => m.status === 'completed');
                const title = byRound || key === tr('No time yet') ? key : manyDays ? formatEventDate(key) : null;
                return (
                    <section key={key} className="space-y-2">
                        {(title || finished) && (
                            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                {title && <h3 className="text-base font-semibold">{title}</h3>}
                                {title && finished && <span className="text-xs font-medium text-green-700">{tr('Done')}</span>}
                                {resting.length > 0 && (
                                    <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                                        <Coffee className="h-3.5 w-3.5" />
                                        {tr('Resting: {map}', { map: resting.map(p => `#${p.seed}`).join(', ') })}
                                    </span>
                                )}
                            </div>
                        )}
                        {list.map(m => (
                            <MatchCard
                                key={m.match_id}
                                bundle={bundle}
                                match={m}
                                isNext={next.has(m.match_id)}
                                onClick={onMatchClick ? () => onMatchClick(m) : undefined}
                                below={renderBelow?.(m)}
                            />
                        ))}
                    </section>
                );
            })}
        </div>
    );
}

export function EventChips({
    events,
    value,
    onChange,
    all,
    badge,
}: {
    events: TournamentEvent[];
    value: number | null;
    onChange: (id: number | null) => void;
    /** Offer "All" */
    all?: boolean;
    badge?: (e: TournamentEvent) => ReactNode;
}) {
    const chip = (id: number | null, label: ReactNode) => (
        <button
            key={id ?? 'all'}
            type="button"
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={cn(
                'shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                value === id ? 'border-[#132d24] bg-[#132d24] text-white' : 'bg-white text-gray-700 hover:bg-gray-50'
            )}
        >
            {label}
        </button>
    );
    return (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0">
            {all && chip(null, tr('All'))}
            {events.map(e => chip(e.id, <>{e.name}{badge?.(e)}</>))}
        </div>
    );
}

// ---------------------------------------------------------------------
// Standings and brackets
// ---------------------------------------------------------------------
export function StandingsTable({ pairs, standings, throughPlaces = 0, showNote = true, unit = tr('Pair') }: {
    pairs: TournamentPair[];
    standings: StandingRow[];
    /** Top places that go through to the knockout */
    throughPlaces?: number;
    showNote?: boolean;
    unit?: string;
}) {
    const pairById = new Map(pairs.map(p => [p.id, p]));
    const anyPlayed = standings.some(r => r.played > 0);
    const medals = !throughPlaces;
    return (
        <div className="space-y-2">
            <div className="overflow-x-auto rounded-lg border bg-white">
                <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-xs text-muted-foreground">
                        <tr>
                            <th className="pl-3 pr-1 py-2 text-left">#</th>
                            <th className="px-2 py-2 text-left">{unit}</th>
                            <th className="px-2 py-2 text-center" title={tr('Played')}>{tr('P')}</th>
                            <th className="px-2 py-2 text-center" title={tr('Won')}>{tr('W')}</th>
                            <th className="px-2 py-2 text-center" title={tr('Lost')}>{tr('L')}</th>
                            <th className="hidden sm:table-cell px-2 py-2 text-center" title={tr('Sets won-lost')}>{tr('Sets')}</th>
                            <th className="hidden sm:table-cell px-2 py-2 text-center" title={tr('Games won-lost')}>{tr('Games')}</th>
                            <th className="px-2 py-2 text-center" title={tr('Game difference')}>+/-</th>
                            <th className="px-3 py-2 text-center font-semibold" title={tr('Points')}>{tr('Pts')}</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {standings.map(r => {
                            const diff = r.gamesWon - r.gamesLost;
                            return (
                                <tr key={r.pairId} className={cn(anyPlayed && (medals ? r.rank === 1 : r.rank <= throughPlaces) && 'bg-[#a3cf08]/10')}>
                                    <td className="pl-3 pr-1 py-2.5 font-semibold">
                                        {anyPlayed && medals && r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank}
                                    </td>
                                    <td className="px-2 py-2.5 leading-snug">
                                        <PairName pair={pairById.get(r.pairId)} />
                                        {r.tiebreakNote && anyPlayed && (
                                            <span className="block sm:inline sm:ml-2 text-[10px] uppercase tracking-wide text-muted-foreground" title={tr('Ahead of the next one on equal points by')}>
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
            {showNote && <RankingNote />}
        </div>
    );
}

const RankingNote = () => (
    <p className="text-xs text-muted-foreground">
        {tr('Ranking: points, then head-to-head between the tied entries, set difference, game difference, games won, then seed. A walkover counts as a win without games.')}
    </p>
);

/** Knockout tree: one column per round, first round on the left. Scrolls sideways on phones. */
export function BracketView({ bundle, eventId, onMatchClick }: { bundle: TournamentBundle; eventId: number; onMatchClick?: (m: TournamentMatch) => void }) {
    const bracket = bundle.matches.filter(m => m.event_id === eventId && m.stage === 'knockout');
    const third = bundle.matches.find(m => m.event_id === eventId && m.stage === 'third_place');
    if (!bracket.length) return null;
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const rounds = Math.max(...bracket.map(m => m.bracket_round ?? 1));

    const side = (m: TournamentMatch, s: 'A' | 'B') => {
        const pair = pairById.get((s === 'A' ? m.pair_a_id : m.pair_b_id) ?? -1);
        const w = matchWinner(m);
        return (
            <div className={cn('flex min-h-[2rem] items-center gap-1.5 px-2 py-1', w === s && 'font-semibold', w && w !== s && 'text-gray-500')}>
                <span className="min-w-0 flex-1 text-[13px] leading-tight">
                    <PairName pair={pair} placeholder={sideSource(m, s, bundle.matches)} />
                </span>
                {m.result_type === 'walkover' && w === s && <span className="text-[10px] text-muted-foreground">W/O</span>}
                {m.sets.map(x => (
                    <span key={x.set_number} className="w-4 shrink-0 text-center text-[13px] tabular-nums">{s === 'A' ? x.games_side_a : x.games_side_b}</span>
                ))}
            </div>
        );
    };
    const card = (m: TournamentMatch) => (
        <button
            type="button"
            disabled={!onMatchClick}
            onClick={() => onMatchClick?.(m)}
            data-testid={`bracket-${m.stage === 'third_place' ? 'third' : `${m.bracket_round}-${m.bracket_pos}`}`}
            className={cn('w-full overflow-hidden rounded-lg border bg-white text-left shadow-sm enabled:hover:border-[#132d24]', m.status === 'in_progress' && 'border-green-400 ring-1 ring-green-300')}
        >
            <div className="flex justify-between bg-gray-50 px-2 py-0.5 text-[10px] text-muted-foreground">
                <span>{tr('Match {match_no}{x}', { match_no: m.match_no, x: m.status === 'in_progress' ? tr(' · playing') : '' })}</span>
                <span>{[timeLabel(m.scheduled_time), m.court && tr('Court {court}', { court: m.court })].filter(Boolean).join(' · ')}</span>
            </div>
            {side(m, 'A')}
            <div className="border-t" />
            {side(m, 'B')}
        </button>
    );

    return (
        <div className="space-y-4">
            <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0" data-testid="bracket">
                <div className="flex w-max min-w-full">
                    {Array.from({ length: rounds }, (_, i) => i + 1).map(r => {
                        const slots = 2 ** (rounds - r);
                        const inRound = new Map(bracket.filter(m => m.bracket_round === r).map(m => [m.bracket_pos, m]));
                        return (
                            <div key={r} className="flex w-60 shrink-0 flex-col sm:w-64">
                                <p className="mb-2 px-3 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">{bracketRoundName(r, rounds)}</p>
                                {/* Equal rows, also for a bye (no match), so the lines meet the next round */}
                                <div className="grid flex-1 auto-rows-fr">
                                    {Array.from({ length: slots }, (_, k) => k + 1).map(pos => {
                                        const m = inRound.get(pos);
                                        // Lines: into this match from the left, and out to the next round on the right
                                        const fed = m && r > 1 && bracket.some(x => x.next_match_id === m.match_id);
                                        return (
                                            <div key={pos} className="relative flex items-center px-3 py-1.5">
                                                {fed && <span className="absolute left-0 top-1/2 h-px w-3 bg-gray-300" />}
                                                {m ? card(m) : <span className="w-full" />}
                                                {m && r < rounds && (
                                                    <>
                                                        <span className="absolute right-0 top-1/2 h-px w-3 bg-gray-300" />
                                                        <span className={cn('absolute right-0 w-px bg-gray-300', pos % 2 ? 'top-1/2 bottom-0' : 'top-0 bottom-1/2')} />
                                                    </>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
            {third && (
                <div className="max-w-[16rem]">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tr('3rd place')}</p>
                    {card(third)}
                </div>
            )}
        </div>
    );
}

/** Tables and bracket of one event, whatever its format. */
export function EventResults({ bundle, event, onMatchClick }: { bundle: TournamentBundle; event: TournamentEvent; onMatchClick?: (m: TournamentMatch) => void }) {
    const pairs = drawnPairs(bundle, event.id);
    const groups = eventGroups(event.id, bundle.matches);
    const has = bundle.matches.some(m => m.event_id === event.id);
    const unit = event.format === 'singles' ? tr('Player') : tr('Pair');
    if (!has) return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('The draw is not made yet.')}</p>;
    const through = normalizeDrawSettings(event.settings).qualifiers;
    return (
        <div className="space-y-6">
            {event.draw_type === 'round_robin' && <StandingsTable pairs={pairs} standings={eventStandings(event, pairs, bundle.matches)} unit={unit} />}
            {groups.length > 0 && (
                <div className="space-y-4">
                    <div className={cn('grid gap-4', groups.length > 1 && 'lg:grid-cols-2')}>
                        {groups.map(g => (
                            <div key={g} className="min-w-0 space-y-2" data-testid={`group-${groupName(g)}`}>
                                <h4 className="font-semibold">{tr('Group {groupName}', { groupName: groupName(g) })}</h4>
                                <StandingsTable pairs={pairs} standings={eventStandings(event, pairs, bundle.matches, g)} throughPlaces={through} showNote={false} unit={unit} />
                            </div>
                        ))}
                    </div>
                    <p className="text-xs text-muted-foreground">{tr('The top {x} of each group {x2} through.', { x: through === 1 ? tr('one') : through, x2: through === 1 ? tr('goes') : tr('go') })}</p>
                    <RankingNote />
                </div>
            )}
            <BracketView bundle={bundle} eventId={event.id} onMatchClick={onMatchClick} />
        </div>
    );
}

const PLACE_LABEL = ['', tr('Champion'), tr('Runner-up'), tr('3rd place')];

/** Champions, runners-up and third places. */
export function Podium({ events, pairs, className }: { events: { name: string; places: { place: number; pair_id: number }[] }[]; pairs: TournamentPair[]; className?: string }) {
    const pairById = new Map(pairs.map(p => [p.id, p]));
    const name = (id: number) => {
        const p = pairById.get(id);
        return p ? pairLabel(p) : '?';
    };
    return (
        <div className={cn('grid gap-3 sm:grid-cols-2', className)} data-testid="podium">
            {events.map((e, i) => {
                const champion = e.places.filter(p => p.place === 1);
                const rest = e.places.filter(p => p.place === 2 || p.place === 3);
                return (
                    <div key={i} className={cn('overflow-hidden rounded-xl border bg-white', events.length === 1 && 'sm:col-span-2')}>
                        <div className="bg-[#132d24] p-4 text-white">
                            <p className="text-xs font-semibold uppercase tracking-wide text-[#a3cf08]">{e.name}</p>
                            {champion.map(p => (
                                <p key={p.pair_id} className="mt-1 text-lg font-bold leading-snug">🏆 {name(p.pair_id)}</p>
                            ))}
                            <p className="text-xs text-white/70">{tr('Champion')}</p>
                        </div>
                        <ul className="divide-y text-sm">
                            {rest.map(p => (
                                <li key={p.pair_id} className="flex items-center gap-2 px-4 py-2.5">
                                    <span>{p.place === 2 ? '🥈' : '🥉'}</span>
                                    <span className="min-w-0 flex-1 font-medium">{name(p.pair_id)}</span>
                                    <span className="text-xs text-muted-foreground">{PLACE_LABEL[p.place]}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                );
            })}
        </div>
    );
}

// ---------------------------------------------------------------------
/** Plain-text version for chat apps (same layout as a hand-written schedule). */
export function tournamentAsText(bundle: TournamentBundle): string {
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const lines: string[] = [];
    const t = bundle.tournament;
    const multi = bundle.events.length > 1;
    lines.push(t.name.toUpperCase());
    lines.push([t.end_date && t.end_date > t.event_date ? `${t.event_date} - ${t.end_date}` : t.event_date, t.location].filter(Boolean).join(' · '));
    for (const e of bundle.events) {
        lines.push('');
        lines.push(multi ? e.name.toUpperCase() : e.format === 'singles' ? tr('PLAYERS') : tr('PAIRS'));
        drawnPairs(bundle, e.id).forEach((p, i) => lines.push(`${p.seed ?? i + 1}. ${pairLabel(p)}${p.group_no ? tr(' (group {groupName})', { groupName: groupName(p.group_no) }) : ''}`));
    }

    const byRound = isPlainRoundRobin(bundle);
    let heading: string | null = null;
    for (const m of bundle.matches) {
        const key = byRound ? tr('ROUND {round_no}', { round_no: m.round_no ?? 0 }) : tr('SCHEDULE {match_date}', { match_date: m.match_date ?? '' }).trim();
        if (key !== heading) {
            heading = key;
            const playing = new Set(bundle.matches.filter(x => x.round_no === m.round_no).flatMap(x => [x.pair_a_id, x.pair_b_id]));
            const resting = byRound ? bundle.pairs.filter(p => p.status === 'confirmed' && !playing.has(p.id)) : [];
            lines.push('');
            lines.push(`${key}${resting.length ? tr(' — #{map} rests', { map: resting.map(p => p.seed).join(', #') }) : ''}`);
        }
        const time = timeLabel(m.scheduled_time);
        const what = byRound ? '' : [multi && eventOf(bundle, m)?.name, matchStageLabel(m, bundle.matches)].filter(Boolean).join(', ');
        const name = (s: 'A' | 'B') => {
            const p = pairById.get((s === 'A' ? m.pair_a_id : m.pair_b_id) ?? -1);
            return p ? pairLabel(p) : (sideSource(m, s, bundle.matches) ?? tr('TBD'));
        };
        lines.push(tr('- Match {match_no}{x}{x2}{x3}', { match_no: m.match_no, x: time ? ` | ${time}` : '', x2: m.court ? tr(' | Court {court}', { court: m.court }) : '', x3: what ? ` | ${what}` : '' }));
        lines.push(`  ${name('A')} — ${name('B')}`);
        lines.push(tr('  Score: {matchScore}', { matchScore: matchScore(m) || '____' }));
    }
    for (const e of bundle.events) {
        const pairs = drawnPairs(bundle, e.id);
        const groups = e.draw_type === 'round_robin' ? [null] : eventGroups(e.id, bundle.matches);
        for (const g of groups) {
            const table = eventStandings(e, pairs, bundle.matches, g);
            if (!table.some(r => r.played > 0)) continue;
            lines.push('');
            lines.push([tr('STANDINGS'), multi && e.name, g && tr('Group {groupName}', { groupName: groupName(g) })].filter(Boolean).join(' - '));
            table.forEach(r => {
                const diff = r.gamesWon - r.gamesLost;
                lines.push(tr('{rank}. {pairLabel} — {won}W {lost}L, games {gamesWon}-{gamesLost} ({x}{diff}), {points} pts', { rank: r.rank, pairLabel: pairLabel(pairById.get(r.pairId)), won: r.won, lost: r.lost, gamesWon: r.gamesWon, gamesLost: r.gamesLost, x: diff > 0 ? '+' : '', diff, points: r.points }));
            });
        }
    }
    return lines.join('\n');
}
