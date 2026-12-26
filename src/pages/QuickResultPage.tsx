import { tr } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Zap, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import { useCreateMatch } from '@/hooks/useMatches';
import { isReachable } from '@/lib/connection';
import { isConnectionError } from '@/lib/db';
import { enqueue } from '@/lib/outbox';
import { useEloRules } from '@/hooks/useRatings';
import { useTeamId } from '@/hooks/useTeamId';
import { buildEloInputs, fetchTeamMatchesForElo } from '@/services/ratingService';
import { computeRatingHistory, EloMatchInput, toISODate } from '@/lib/elo';
import { RatingDelta, formatRating } from '@/components/rankings/RatingBits';
import { cn } from '@/lib/utils';
import { PlayerSlot } from '@/components/tournaments/PlayerSlot';

type Format = 'singles' | 'doubles';
type Side = 'A' | 'B';

/** A slot is either a team player ("p:<id>") or a guest name. */
interface Slot {
    playerId: string;
    guestName: string;
}

const emptySlot = (): Slot => ({ playerId: '', guestName: '' });

interface ParsedSet {
    a: number;
    b: number;
    tiebreak: string | null;
}

/** Parses "6-4 3-6 10-8", "6/4, 7-6(5)" … */
function parseScore(score: string): { sets: ParsedSet[]; error: string | null } {
    const trimmed = score.trim();
    if (!trimmed) return { sets: [], error: null };
    const parts = trimmed.split(/[\s,;]+/).filter(Boolean);
    const sets: ParsedSet[] = [];
    for (const part of parts) {
        const m = part.match(/^(\d{1,2})\s*[-/:]\s*(\d{1,2})(?:\((\d{1,2})\))?$/);
        if (!m) return { sets: [], error: tr('Cannot read "{part}". Use a format like 6-4 3-6 10-8', { part }) };
        sets.push({ a: parseInt(m[1], 10), b: parseInt(m[2], 10), tiebreak: m[3] ?? null });
    }
    return { sets, error: null };
}

/** Team players given in the address ("12,15"), filled up with empty slots. */
const slotsFrom = (ids: string | null): Slot[] => {
    const filled = (ids ?? '').split(',').filter(id => /^\d+$/.test(id)).slice(0, 2).map(playerId => ({ playerId, guestName: '' }));
    return [...filled, emptySlot(), emptySlot()].slice(0, 2);
};

/** ?a=1,2&b=3,4&date=…&venue=… fills in a game of a club session; saving goes back there. */
export default function QuickResultPage() {
    const navigate = useNavigate();
    const [given] = useSearchParams();
    const fromSession = given.has('a') && given.has('b');
    const teamId = useTeamId();
    const { data: players } = usePlayers();
    const { data: rules } = useEloRules();
    const createMatch = useCreateMatch();

    const { data: teamMatches } = useQuery({
        queryKey: ['matches', 'elo', teamId],
        queryFn: () => fetchTeamMatchesForElo(teamId!),
        enabled: !!teamId,
    });

    const [format, setFormat] = useState<Format>(given.get('a')?.includes(',') ? 'doubles' : 'singles');
    const [sideA, setSideA] = useState<Slot[]>(() => slotsFrom(given.get('a')));
    const [sideB, setSideB] = useState<Slot[]>(() => slotsFrom(given.get('b')));
    const [winner, setWinner] = useState<Side | null>(null);
    const [score, setScore] = useState('');
    const [date, setDate] = useState(given.get('date') || toISODate(new Date()));
    const [venue, setVenue] = useState(given.get('venue') ?? '');
    const [surface, setSurface] = useState('hard');
    const [submitError, setSubmitError] = useState<string | null>(null);

    const slotsPerSide = format === 'doubles' ? 2 : 1;
    const activeA = sideA.slice(0, slotsPerSide);
    const activeB = sideB.slice(0, slotsPerSide);

    const playerName = (id: number) => players?.find(p => p.player_id === id)?.full_name || tr('Player {id}', { id });
    const slotId = (s: Slot) => (s.playerId ? parseInt(s.playerId, 10) : null);
    const slotFilled = (s: Slot) => !!s.playerId || !!s.guestName.trim();
    const slotLabel = (s: Slot) => (s.playerId ? playerName(parseInt(s.playerId, 10)) : s.guestName.trim());

    const parsed = useMemo(() => parseScore(score), [score]);

    // The side that won more sets in the typed score (side A first)
    const scoreWinner: Side | null = useMemo(() => {
        if (parsed.error || parsed.sets.length === 0) return null;
        const aSets = parsed.sets.filter(x => x.a > x.b).length;
        const bSets = parsed.sets.filter(x => x.b > x.a).length;
        return aSets > bSets ? 'A' : bSets > aSets ? 'B' : null;
    }, [parsed]);
    // Picking a winner is optional when the score already says who won
    const effectiveWinner: Side | null = winner ?? scoreWinner;
    const takenIds = useMemo(
        () => new Set([...activeA, ...activeB].map(x => x.playerId).filter(Boolean)),
        [activeA, activeB]
    );

    const addSet = (a: number, b: number) => {
        setScore(prev => (prev.trim() ? `${prev.trim()} ${a}-${b}` : `${a}-${b}`));
    };

    const validation = useMemo(() => {
        const errors: string[] = [];
        const warnings: string[] = [];
        if (![...activeA, ...activeB].every(slotFilled)) errors.push(tr('Fill in every player (team player or guest name).'));
        const ids = [...activeA, ...activeB].map(slotId).filter((x): x is number => x != null);
        if (new Set(ids).size !== ids.length) errors.push(tr('The same player is selected twice.'));
        if (!activeA.some(s => s.playerId) && !activeB.some(s => s.playerId)) errors.push(tr('At least one team player is needed.'));
        if (!effectiveWinner) errors.push(tr('Enter the score or tap the side that won.'));
        if (!date) errors.push(tr('Choose a date.'));
        if (parsed.error) errors.push(parsed.error);
        if (winner && scoreWinner && scoreWinner !== winner) {
            warnings.push(tr('The score suggests the other side won. Score is read from side A\'s point of view.'));
        }
        return { errors, warnings };
    }, [activeA, activeB, effectiveWinner, winner, scoreWinner, date, parsed]);

    // Elo preview: replay the whole team history with this match inserted at its date
    const preview = useMemo(() => {
        if (!rules || !teamMatches || !effectiveWinner) return null;
        if (![...activeA, ...activeB].every(slotFilled)) return null;
        const hypothetical: EloMatchInput = {
            match_id: -1,
            match_date: date,
            order_key: '￿', // after every other match that day
            format,
            winner: effectiveWinner,
            sideA: activeA.map(slotId),
            sideB: activeB.map(slotId),
        };
        const ids = [...hypothetical.sideA, ...hypothetical.sideB].filter((x): x is number => x != null);
        if (new Set(ids).size !== ids.length) return null;
        const events = computeRatingHistory([...buildEloInputs(teamMatches), hypothetical], rules);
        return events.filter(e => e.match_id === -1);
    }, [rules, teamMatches, effectiveWinner, activeA, activeB, date, format]);

    const updateSlot = (side: Side, index: number, patch: Partial<Slot>) => {
        const setter = side === 'A' ? setSideA : setSideB;
        setter(prev => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
    };

    const handleSubmit = () => {
        setSubmitError(null);
        if (validation.errors.length > 0 || !effectiveWinner) return;

        const toPlayers = (slots: Slot[], side: Side) =>
            slots.map((s, i) => ({
                player_id: slotId(s),
                display_name: slotLabel(s) || (side === 'A' ? tr('Player {x}', { x: i + 1 }) : tr('Opponent {x}', { x: i + 1 })),
                side,
                role: side === 'A' ? (i === 0 ? 'player' : 'partner') : `opponent_${i + 1}`,
                is_tracked: side === 'A',
            }));

        const now = new Date().toISOString();
        const clientId = crypto.randomUUID();
        const result = {
            match: {
                client_id: clientId,
                match_date: date,
                location: venue.trim() || null,
                surface,
                format,
                final_result: effectiveWinner === 'A' ? 'win' : 'loss',
                score_line: score.trim() || null,
                match_type: 'quick',
                status: 'completed' as const,
                completed_at: now,
            },
            players: [...toPlayers(activeA, 'A'), ...toPlayers(activeB, 'B')] as any,
            sets: parsed.sets.map((s, i) => ({
                set: {
                    set_number: i + 1,
                    games_side_a: s.a,
                    games_side_b: s.b,
                    tiebreak_played: s.tiebreak != null || (Math.max(s.a, s.b) === 7 && Math.min(s.a, s.b) === 6),
                    tiebreak_score: s.tiebreak,
                    notes: null,
                },
                techStats: [],
                tacticalStats: [],
                pmStats: [],
            })),
        };
        // Every try sends the same client_id, so a result whose answer got lost is not added twice
        const keepOnDevice = () => {
            const body = { ...result, match: { ...result.match, team_id: teamId } };
            enqueue({ kind: 'newMatch', clientId, body }, `${sideName('A')} – ${sideName('B')}`);
            navigate(fromSession ? '/dashboard/sessions' : '/dashboard/matches');
        };
        if (!isReachable()) return keepOnDevice();
        createMatch.mutate(result, {
            onSuccess: () => navigate(fromSession ? '/dashboard/sessions' : '/dashboard/rankings'),
            onError: err => {
                if (isConnectionError(err)) keepOnDevice();
                else setSubmitError(err.message || tr('Failed to save the result'));
            },
        });
    };

    const sideName = (side: Side) => {
        const names = (side === 'A' ? activeA : activeB).filter(slotFilled).map(slotLabel);
        return names.length ? names.join(' & ') : tr('Side {side}', { side });
    };
    const quickSets: [number, number][] = [[6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 5], [7, 6]];

    return (
        <div className="max-w-3xl mx-auto space-y-4 sm:space-y-6 pb-32 lg:pb-12">
            <div className="flex items-center gap-2 sm:gap-4">
                <Button variant="ghost" size="icon" className="-ml-2 shrink-0" aria-label={tr('Back')} onClick={() => navigate(-1)}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                        <Zap className="h-6 w-6 sm:h-7 sm:w-7 text-[#a3cf08]" /> {tr('Quick Result')}
                    </h2>
                    <p className="text-sm text-muted-foreground">{tr('Players, score, save. Elo updates automatically.')}</p>
                </div>
            </div>

            {/* Format */}
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-200/70 p-1">
                {(['singles', 'doubles'] as Format[]).map(f => (
                    <button
                        key={tr(f)}
                        type="button"
                        onClick={() => setFormat(f)}
                        className={cn(
                            'h-10 rounded-md text-sm font-medium capitalize transition-colors',
                            format === f ? 'bg-white text-[#132d24] shadow-sm' : 'text-gray-600'
                        )}
                    >
                        {tr(f)}
                    </button>
                ))}
            </div>

            {/* Sides */}
            <div className="grid gap-3 md:grid-cols-2">
                {(['A', 'B'] as Side[]).map(side => {
                    const slots = side === 'A' ? activeA : activeB;
                    const isWinner = effectiveWinner === side;
                    const isLoser = !!effectiveWinner && !isWinner;
                    return (
                        <div
                            key={side}
                            className={cn(
                                'rounded-xl border-2 bg-white p-3 space-y-2 transition-colors',
                                isWinner ? 'border-[#7fa106] bg-[#a3cf08]/10' : isLoser ? 'border-gray-200 opacity-90' : 'border-gray-200'
                            )}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-gray-700">{side === 'A' ? tr('Side A') : tr('Side B')}</span>
                                <button
                                    type="button"
                                    onClick={() => setWinner(winner === side ? null : side)}
                                    aria-pressed={isWinner}
                                    className={cn(
                                        'inline-flex h-9 items-center gap-1 rounded-full border px-3 text-sm font-medium transition-colors',
                                        isWinner ? 'border-[#132d24] bg-[#132d24] text-white' : 'bg-white text-gray-700'
                                    )}
                                >
                                    <Trophy className={cn('h-4 w-4', isWinner && 'text-[#a3cf08]')} />
                                    {isWinner ? tr('Won') : tr('Won?')}
                                </button>
                            </div>
                            {slots.map((slot, i) => (
                                <PlayerSlot
                                    key={i}
                                    slot={slot}
                                    players={players || []}
                                    taken={takenIds}
                                    placeholder={i === 0 ? tr('Select player…') : tr('Select partner…')}
                                    onChange={patch => updateSlot(side, i, patch)}
                                />
                            ))}
                        </div>
                    );
                })}
            </div>

            {/* Score */}
            <Card>
                <CardContent className="pt-4 sm:pt-6 space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                        <label htmlFor="qr-score" className="text-sm font-medium">{tr('Score')} <span className="font-normal text-muted-foreground">{tr('(side A first)')}</span></label>
                        {score && (
                            <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setScore('')}>{tr('Clear')}</button>
                        )}
                    </div>
                    <Input id="qr-score" inputMode="text" placeholder="6-4 3-6 10-8" value={score} onChange={e => setScore(e.target.value)} />
                    <div className="space-y-1.5">
                        <p className="text-xs text-muted-foreground">{tr('Or tap to add a set. Side A won:')}</p>
                        <div className="grid grid-cols-7 gap-1.5 sm:flex sm:flex-wrap">
                            {quickSets.map(([w, l]) => (
                                <button key={`a${w}${l}`} type="button" onClick={() => addSet(w, l)} className="h-10 sm:min-w-[3rem] rounded-md border bg-white px-1 sm:px-2 text-sm font-semibold tabular-nums active:bg-gray-100">
                                    {w}-{l}
                                </button>
                            ))}
                        </div>
                        <p className="text-xs text-muted-foreground">{tr('Side B won:')}</p>
                        <div className="grid grid-cols-7 gap-1.5 sm:flex sm:flex-wrap">
                            {quickSets.map(([w, l]) => (
                                <button key={`b${w}${l}`} type="button" onClick={() => addSet(l, w)} className="h-10 sm:min-w-[3rem] rounded-md border bg-white px-1 sm:px-2 text-sm font-semibold tabular-nums text-gray-600 active:bg-gray-100">
                                    {l}-{w}
                                </button>
                            ))}
                        </div>
                    </div>
                    {parsed.sets.length > 0 && !parsed.error && (
                        <p className="text-sm">
                            {tr('{n} set{x}', { n: parsed.sets.length, x: parsed.sets.length > 1 ? 's' : '' })}
                            {scoreWinner && <> · <strong>{sideName(scoreWinner)}</strong> {tr('won')}</>}
                        </p>
                    )}
                    {parsed.error && <p className="text-sm text-red-700">{parsed.error}</p>}
                </CardContent>
            </Card>

            {/* Details */}
            <details className="group rounded-xl border bg-white">
                <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm">
                    <span className="font-medium">{tr('Date, venue, surface')}</span>
                    <span className="text-muted-foreground">
                        {date === toISODate(new Date()) ? tr('Today') : date} · <span className="capitalize">{tr(surface)}</span>{venue ? ` · ${venue}` : ''}
                    </span>
                </summary>
                <div className="grid gap-4 border-t p-4 sm:grid-cols-3">
                    <div className="space-y-2">
                        <label className="text-sm font-medium">{tr('Date')}</label>
                        <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <label className="text-sm font-medium">{tr('Venue')}</label>
                        <Input placeholder={tr('Court / club')} value={venue} onChange={e => setVenue(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <label className="text-sm font-medium">{tr('Surface')}</label>
                        <select
                            value={surface}
                            onChange={e => setSurface(e.target.value)}
                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        >
                            <option value="hard">{tr('Hard')}</option>
                            <option value="clay">{tr('Clay')}</option>
                            <option value="grass">{tr('Grass')}</option>
                            <option value="carpet">{tr('Carpet')}</option>
                        </select>
                    </div>
                </div>
            </details>

            {/* Elo preview */}
            <Card>
                <CardHeader className="pb-2">
                    <CardTitle className="text-base">{tr('Elo preview')}</CardTitle>
                </CardHeader>
                <CardContent>
                    {!preview ? (
                        <p className="text-sm text-muted-foreground">{tr('Pick the players and the score to see how ratings will change.')}</p>
                    ) : preview.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{tr('No team players in this match, so no rating changes.')}</p>
                    ) : (
                        <div className="divide-y">
                            {preview.map(e => (
                                <div key={e.player_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                                    <span className="font-medium min-w-0">
                                        {playerName(e.player_id)}
                                        <span className={cn('ml-2 text-xs', e.result === 'win' ? 'text-green-600' : 'text-red-600')}>
                                            {e.result === 'win' ? tr('W') : tr('L')}
                                        </span>
                                    </span>
                                    <span className="shrink-0 tabular-nums">
                                        {formatRating(e.rating_before)} → <strong>{formatRating(e.rating_after)}</strong>{' '}
                                        (<RatingDelta value={e.delta} />)
                                    </span>
                                </div>
                            ))}
                            {[...activeA, ...activeB].filter(s => !s.playerId && s.guestName.trim()).map((s, i) => (
                                <div key={`g${i}`} className="flex items-center justify-between py-2 text-sm text-muted-foreground">
                                    <span>{tr('{guestName} (guest)', { guestName: s.guestName.trim() })}</span>
                                    <span>{tr('not rated')}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </CardContent>
            </Card>

            {validation.warnings.map(w => (
                <div key={w} className="rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-800">{w}</div>
            ))}
            {submitError && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{submitError}</div>
            )}

            {/* Save bar: sits above the phone tab bar */}
            <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t bg-white/95 px-4 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
                <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
                    <p className={cn('text-xs leading-snug', validation.errors.length ? 'text-muted-foreground' : 'text-green-700 font-medium')}>
                        {validation.errors[0] || tr('Ready: {sideName} won{x}.', { sideName: sideName(effectiveWinner!), x: score.trim() ? ` ${score.trim()}` : '' })}
                    </p>
                    <Button size="lg" className="shrink-0 px-6" onClick={handleSubmit} disabled={validation.errors.length > 0 || createMatch.isPending}>
                        {createMatch.isPending ? tr('Saving…') : tr('Save result')}
                    </Button>
                </div>
            </div>
        </div>
    );
}
