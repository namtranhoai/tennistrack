import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Copy, ExternalLink, Link2, Link2Off, MapPin, Pencil, Printer, Trash2, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import {
    useClearResult,
    useDeleteTournament,
    useRecordResult,
    useSetPublicLink,
    useTournament,
    useUpdateMatchSlot,
    useUpdatePair,
} from '@/hooks/useTournaments';
import {
    describeScoring,
    formatSets,
    normalizeScoring,
    pairLabel,
    parseScoreLine,
    TournamentScoring,
    validateScore,
} from '@/lib/tournament';
import {
    matchWinner,
    PairName,
    publicUrl,
    STATUS_LABEL,
    ScheduleList,
    StandingsTable,
    tournamentAsText,
    useStandings,
    formatEventDate,
    UpNextCard,
} from '@/components/tournaments/TournamentViews';
import { PlayerSlot, Slot, slotFilled, slotToPlayer } from '@/components/tournaments/PlayerSlot';
import type { TournamentBundle, TournamentMatch, TournamentPair } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

type Tab = 'schedule' | 'standings' | 'pairs';

export default function TournamentDetailPage() {
    const { id } = useParams<{ id: string }>();
    const tournamentId = parseInt(id || '0', 10);
    const navigate = useNavigate();
    const { data: bundle, isLoading, error } = useTournament(tournamentId);
    const standings = useStandings(bundle);
    const setPublicLink = useSetPublicLink();
    const deleteTournament = useDeleteTournament();

    const [chosenTab, setTab] = useState<Tab | null>(null);
    const [openMatch, setOpenMatch] = useState<number | null>(null);
    const [flash, setFlash] = useState<string | null>(null);

    useEffect(() => {
        if (!flash) return;
        const t = setTimeout(() => setFlash(null), 2500);
        return () => clearTimeout(t);
    }, [flash]);

    if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading tournament…</div>;
    if (error || !bundle) {
        return (
            <div className="p-8 text-center space-y-2">
                <p className="text-red-600">Could not load this tournament.</p>
                <p className="text-xs text-muted-foreground">{(error as any)?.message}</p>
                <Button variant="outline" onClick={() => navigate('/dashboard/tournaments')}>Back to tournaments</Button>
            </div>
        );
    }

    const t = bundle.tournament;
    const scoring = normalizeScoring(t.scoring);
    const done = bundle.matches.filter(m => m.status === 'completed').length;
    // Once every match is played, open on the final standings
    const tab: Tab = chosenTab ?? (bundle.matches.length > 0 && done === bundle.matches.length ? 'standings' : 'schedule');

    const copy = async (text: string, message: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setFlash(message);
        } catch {
            window.prompt('Copy this:', text);
        }
    };

    const togglePublic = () => {
        const enabling = !t.public_token;
        if (!enabling && !window.confirm('Turn off the public link? People who have it will no longer see the tournament.')) return;
        setPublicLink.mutate(
            { id: t.id, enabled: enabling },
            { onSuccess: token => token && copy(publicUrl(token), 'Public link created and copied') }
        );
    };

    const handleDelete = () => {
        if (!window.confirm(`Delete "${t.name}" with all ${bundle.matches.length} matches and their results? Elo ratings are recalculated. This cannot be undone.`)) return;
        deleteTournament.mutate(t.id, { onSuccess: () => navigate('/dashboard/tournaments') });
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-12">
            <div className="flex items-start gap-2 sm:gap-4">
                <Button variant="ghost" size="icon" className="-ml-2 shrink-0 print:hidden" aria-label="Back to tournaments" onClick={() => navigate('/dashboard/tournaments')}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div className="flex-1 min-w-0">
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight break-words">
                        <Trophy className="inline h-6 w-6 sm:h-7 sm:w-7 mr-2 -mt-1 text-[#a3cf08]" />
                        {t.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDate(t.event_date)}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                        <span className="capitalize">{t.format}</span>
                        <span>{describeScoring(scoring)}</span>
                    </div>
                    {t.notes && <p className="mt-2 rounded-md bg-[#a3cf08]/10 px-3 py-2 text-sm">{t.notes}</p>}
                </div>
            </div>

            {/* Progress */}
            <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                    <span className={cn(
                        'rounded-full px-2 py-0.5 font-medium',
                        t.status === 'completed' ? 'bg-gray-100 text-gray-700' : t.status === 'in_progress' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                    )}>
                        {STATUS_LABEL[t.status]}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{done} of {bundle.matches.length} matches played</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-gray-200">
                    <div className="h-full rounded-full bg-[#a3cf08] transition-all" style={{ width: `${bundle.matches.length ? (done / bundle.matches.length) * 100 : 0}%` }} />
                </div>
            </div>

            {/* Toolbar: one scrollable row on phones */}
            <div className="-mx-4 px-4 flex items-center gap-2 overflow-x-auto no-scrollbar sm:mx-0 sm:px-0 sm:flex-wrap print:hidden">
                {t.public_token ? (
                    <>
                        <Button size="sm" className="shrink-0" onClick={() => copy(publicUrl(t.public_token!), 'Public link copied')}>
                            <Link2 className="h-4 w-4 mr-1" /> Copy public link
                        </Button>
                        <a href={publicUrl(t.public_token)} target="_blank" rel="noreferrer" className="shrink-0 inline-flex h-9 items-center rounded-md border bg-white px-3 text-sm hover:bg-gray-50">
                            <ExternalLink className="h-4 w-4 mr-1" /> Open
                        </a>
                    </>
                ) : (
                    <Button size="sm" variant="outline" className="shrink-0" onClick={togglePublic} disabled={setPublicLink.isPending}>
                        <Link2 className="h-4 w-4 mr-1" /> Create public link
                    </Button>
                )}
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => copy(tournamentAsText(bundle, standings), 'Schedule copied as text')}>
                    <Copy className="h-4 w-4 mr-1" /> Copy as text
                </Button>
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => window.print()}>
                    <Printer className="h-4 w-4 mr-1" /> Print / PDF
                </Button>
                {t.public_token && (
                    <Button size="sm" variant="ghost" className="shrink-0" onClick={togglePublic} disabled={setPublicLink.isPending}>
                        <Link2Off className="h-4 w-4 mr-1" /> Turn off link
                    </Button>
                )}
            </div>
            {flash && (
                <div role="status" className="fixed inset-x-4 bottom-24 z-40 mx-auto max-w-sm rounded-lg bg-[#132d24] px-4 py-3 text-center text-sm font-medium text-white shadow-lg lg:bottom-8 print:hidden">
                    {flash}
                </div>
            )}

            {/* Tabs (stick under the phone header while scrolling) */}
            <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-4 px-4 bg-gray-50/95 backdrop-blur sm:mx-0 sm:px-0 print:hidden">
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-gray-200/70 p-1 my-2">
                    {(['schedule', 'standings', 'pairs'] as Tab[]).map(key => (
                        <button
                            key={key}
                            onClick={() => setTab(key)}
                            className={cn(
                                'rounded-md py-2 text-sm font-medium capitalize transition-colors',
                                tab === key ? 'bg-white text-[#132d24] shadow-sm' : 'text-gray-600'
                            )}
                        >
                            {key === 'pairs' && t.format === 'singles' ? 'players' : key}
                        </button>
                    ))}
                </div>
            </div>

            {/* Printed version shows standings above the schedule */}
            <div className={cn(tab === 'standings' ? 'block' : 'hidden', 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold mb-2">Standings</h3>
                <StandingsTable bundle={bundle} standings={standings} />
            </div>

            <div className={cn(tab === 'schedule' ? 'block' : 'hidden', 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold my-2">Schedule</h3>
                <div className="mb-4 print:hidden">
                    <UpNextCard
                        bundle={bundle}
                        onMatchClick={m => {
                            setOpenMatch(m.match_id);
                            setTimeout(() => document.getElementById(`match-${m.match_id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
                        }}
                    />
                </div>
                <p className="mb-3 text-sm text-muted-foreground print:hidden">Tap a match to enter its score or change the time and court.</p>
                <ScheduleList
                    bundle={bundle}
                    onMatchClick={m => setOpenMatch(prev => (prev === m.match_id ? null : m.match_id))}
                    renderBelow={m =>
                        openMatch === m.match_id ? (
                            <MatchEditor
                                key={m.match_id}
                                bundle={bundle}
                                match={m}
                                scoring={scoring}
                                onDone={message => {
                                    setOpenMatch(null);
                                    if (message) setFlash(message);
                                }}
                            />
                        ) : null
                    }
                />
                {bundle.matches.some(m => m.status === 'completed') && (
                    <p className="mt-3 text-xs text-muted-foreground print:hidden">
                        Results count for team Elo like any other match. See <Link to="/dashboard/rankings" className="underline">Rankings</Link>.
                    </p>
                )}
            </div>

            {tab === 'pairs' && (
                <div className="print:hidden space-y-6">
                    <PairsEditor bundle={bundle} />
                    <div className="rounded-xl border border-red-200 bg-white p-4 flex flex-wrap items-center gap-3">
                        <div className="flex-1 min-w-[12rem]">
                            <p className="text-sm font-medium">Delete tournament</p>
                            <p className="text-xs text-muted-foreground">Removes every match and result. Elo is recalculated.</p>
                        </div>
                        <Button size="sm" variant="outline" className="border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={handleDelete} disabled={deleteTournament.isPending}>
                            <Trash2 className="h-4 w-4 mr-1" /> Delete
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------
// Score / slot editor for one match
// ---------------------------------------------------------------------

function MatchEditor({
    bundle,
    match,
    scoring,
    onDone,
}: {
    bundle: TournamentBundle;
    match: TournamentMatch;
    scoring: TournamentScoring;
    onDone: (message?: string) => void;
}) {
    const recordResult = useRecordResult();
    const clearResult = useClearResult();
    const updateSlot = useUpdateMatchSlot();
    const pairById = new Map(bundle.pairs.map(p => [p.id, p]));
    const pairA = pairById.get(match.pair_a_id ?? -1);
    const pairB = pairById.get(match.pair_b_id ?? -1);

    const initialScore = match.sets.length
        ? formatSets(match.sets.map(s => ({ a: s.games_side_a, b: s.games_side_b, tiebreak: s.tiebreak_score })))
        : '';
    const [score, setScore] = useState(initialScore);
    const [manualWinner, setManualWinner] = useState<'A' | 'B' | null>(match.status === 'completed' ? matchWinner(match) : null);
    const [time, setTime] = useState(match.scheduled_time?.slice(0, 5) || '');
    const [court, setCourt] = useState(match.court || '');
    const [error, setError] = useState<string | null>(null);

    const parsed = useMemo(() => parseScoreLine(score), [score]);
    const check = useMemo(() => (parsed.error ? null : validateScore(parsed.sets, scoring)), [parsed, scoring]);
    const winner = check?.winner ?? manualWinner;
    const scoreLooksOff = !!check && check.problems.length > 0;

    const busy = recordResult.isPending || clearResult.isPending || updateSlot.isPending;
    const slotChanged = time !== (match.scheduled_time?.slice(0, 5) || '') || court !== (match.court || '');

    const save = async () => {
        setError(null);
        try {
            if (slotChanged) {
                await updateSlot.mutateAsync({ matchId: match.match_id, patch: { scheduled_time: time || null, court: court.trim() || null } });
            }
            if (score.trim()) {
                if (parsed.error) throw new Error(parsed.error);
                if (!winner) throw new Error('Choose the winner.');
                await recordResult.mutateAsync({ tournamentId: bundle.tournament.id, matchId: match.match_id, sets: parsed.sets, winner });
            }
            onDone(score.trim() ? `Match ${match.match_no}: result saved` : 'Time and court saved');
        } catch (err: any) {
            setError(err?.message || 'Could not save');
        }
    };

    const clear = () => {
        if (!window.confirm('Remove this result? The match goes back to "not played" and Elo is recalculated.')) return;
        clearResult.mutate({ tournamentId: bundle.tournament.id, matchId: match.match_id }, { onSuccess: () => onDone('Result removed'), onError: (e: any) => setError(e?.message) });
    };

    // One-tap set scores for this format (winner's games first)
    const g = scoring.games;
    const quick: [number, number][] = [
        ...Array.from({ length: Math.max(0, g - 1) }, (_, i) => [g, i] as [number, number]),
        [g + 1, g - 1],
        ...(scoring.tiebreakAt === g ? [[g + 1, g] as [number, number]] : []),
    ];
    const oneSet = scoring.setsToWin === 1;
    const tap = (a: number, b: number) => {
        setManualWinner(null);
        setScore(prev => (oneSet || !prev.trim() ? `${a}-${b}` : `${prev.trim()} ${a}-${b}`));
    };
    const [showSlot, setShowSlot] = useState(false);

    return (
        <div className="border-t bg-gray-50 p-3 space-y-3 print:hidden" onClick={e => e.stopPropagation()}>
            {([['A', pairA], ['B', pairB]] as const).map(([side, pair]) => (
                <div key={side} className="space-y-1">
                    <p className="text-xs font-medium text-gray-700">
                        {pair ? `#${pair.seed}` : `Side ${side}`} won{oneSet ? '' : ' a set'}:
                    </p>
                    <div className="grid grid-cols-7 gap-1.5 sm:flex sm:flex-wrap">
                        {quick.map(([w, l]) => {
                            const a = side === 'A' ? w : l;
                            const b = side === 'A' ? l : w;
                            const selected = oneSet && score.trim() === `${a}-${b}`;
                            return (
                                <button
                                    key={`${w}-${l}`}
                                    type="button"
                                    onClick={() => tap(a, b)}
                                    className={cn(
                                        'h-11 sm:min-w-[3.25rem] rounded-md border px-1 sm:px-2 text-base font-semibold tabular-nums transition-colors',
                                        selected ? 'border-[#132d24] bg-[#132d24] text-white' : 'bg-white active:bg-gray-100'
                                    )}
                                >
                                    {w}-{l}
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}

            <div className="space-y-1">
                <label className="text-xs font-medium">Or type the score ({pairA ? `#${pairA.seed}` : 'side A'} first)</label>
                <div className="flex gap-2">
                    <Input
                        inputMode="numeric"
                        placeholder={oneSet ? `${g}-4` : `${g}-4 3-${g} 10-8`}
                        value={score}
                        onChange={e => setScore(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && save()}
                    />
                    {score && (
                        <Button type="button" variant="ghost" className="shrink-0" onClick={() => { setScore(''); setManualWinner(null); }}>
                            Clear
                        </Button>
                    )}
                </div>
            </div>

            {parsed.error && <p className="text-xs text-red-700">{parsed.error}</p>}
            {scoreLooksOff && score.trim() && (
                <p className="text-xs text-yellow-800">
                    {check!.problems[0]} {check!.winner ? '' : 'Choose the winner below if the match ended early (retirement, time limit).'}
                </p>
            )}

            {score.trim() && !parsed.error && (check?.winner ? (
                <p className="text-sm">
                    Winner: <strong>{(check.winner === 'A' ? pairA : pairB) ? pairLabel((check.winner === 'A' ? pairA : pairB)!) : `Side ${check.winner}`}</strong>
                </p>
            ) : (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-xs text-muted-foreground">Winner:</span>
                    {([['A', pairA], ['B', pairB]] as const).map(([side, pair]) => (
                        <button
                            key={side}
                            type="button"
                            onClick={() => setManualWinner(side)}
                            className={cn(
                                'rounded-md border px-3 py-2 text-sm text-left',
                                winner === side ? 'border-green-600 bg-green-50 font-semibold text-green-800' : 'bg-white'
                            )}
                        >
                            {pair ? pairLabel(pair) : `Side ${side}`}
                        </button>
                    ))}
                </div>
            ))}

            {showSlot || slotChanged ? (
                <div className="grid grid-cols-2 gap-3 sm:max-w-xs">
                    <div className="space-y-1">
                        <label className="text-xs font-medium">Time</label>
                        <Input type="time" value={time} onChange={e => setTime(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs font-medium">Court</label>
                        <Input value={court} onChange={e => setCourt(e.target.value)} />
                    </div>
                </div>
            ) : (
                <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setShowSlot(true)}>
                    Change time or court
                </button>
            )}

            {error && <p className="text-sm text-red-700">{error}</p>}

            <div className="flex flex-wrap items-center gap-2">
                <Button className="flex-1 sm:flex-none sm:min-w-[9rem]" onClick={save} disabled={busy || (!score.trim() && !slotChanged) || (!!score.trim() && (!!parsed.error || !winner))}>
                    {busy ? 'Saving…' : match.status === 'completed' ? 'Update result' : score.trim() ? 'Save result' : 'Save time'}
                </Button>
                <Button variant="ghost" onClick={() => onDone()}>Cancel</Button>
            </div>
            <div className="flex items-center gap-3 text-xs">
                <Link to={`/dashboard/matches/${match.match_id}`} className="text-muted-foreground underline">
                    Match page
                </Link>
                {match.status === 'completed' && (
                    <button type="button" className="ml-auto text-red-600 underline disabled:opacity-50" onClick={clear} disabled={busy}>
                        Remove result
                    </button>
                )}
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------
// Pairs: rename / swap players (also updates every match of the pair)
// ---------------------------------------------------------------------

function PairsEditor({ bundle }: { bundle: TournamentBundle }) {
    const { data: players = [] } = usePlayers();
    const updatePair = useUpdatePair();
    const [editing, setEditing] = useState<number | null>(null);
    const [slots, setSlots] = useState<[Slot, Slot]>([{ playerId: '', guestName: '' }, { playerId: '', guestName: '' }]);
    const [error, setError] = useState<string | null>(null);
    const isDoubles = bundle.tournament.format === 'doubles';

    const start = (p: TournamentPair) => {
        const toSlot = (id: number | null, name: string | null): Slot =>
            id ? { playerId: String(id), guestName: '' } : { playerId: '', guestName: name || '' };
        setSlots([toSlot(p.player1_id, p.player1_name), toSlot(p.player2_id, p.player2_name)]);
        setEditing(p.id);
        setError(null);
    };

    const save = (p: TournamentPair) => {
        const needed = isDoubles ? slots : [slots[0]];
        if (!needed.every(slotFilled)) return setError('Fill in every player.');
        const a = slotToPlayer(slots[0], players);
        const b = isDoubles ? slotToPlayer(slots[1], players) : null;
        const otherIds = new Set(
            bundle.pairs.filter(x => x.id !== p.id).flatMap(x => [x.player1_id, x.player2_id]).filter(Boolean)
        );
        if ((a.id && otherIds.has(a.id)) || (b?.id && otherIds.has(b.id))) return setError('That player is already in another pair.');
        updatePair.mutate(
            {
                pair: { ...p, player1_id: a.id, player1_name: a.name, player2_id: b?.id ?? null, player2_name: b?.name ?? null },
                matches: bundle.matches,
            },
            { onSuccess: () => setEditing(null), onError: (e: any) => setError(e?.message || 'Could not save') }
        );
    };

    return (
        <Card>
            <CardContent className="pt-6 space-y-2">
                {bundle.pairs.map(p => {
                    const played = bundle.matches.filter(m => m.status === 'completed' && (m.pair_a_id === p.id || m.pair_b_id === p.id)).length;
                    const total = bundle.matches.filter(m => m.pair_a_id === p.id || m.pair_b_id === p.id).length;
                    return (
                        <div key={p.id} className="rounded-lg border p-3">
                            {editing === p.id ? (
                                <div className="space-y-2">
                                    <div className={cn('grid gap-2', isDoubles && 'sm:grid-cols-2')}>
                                        <PlayerSlot slot={slots[0]} players={players} onChange={patch => setSlots(s => [{ ...s[0], ...patch }, s[1]])} />
                                        {isDoubles && (
                                            <PlayerSlot slot={slots[1]} players={players} onChange={patch => setSlots(s => [s[0], { ...s[1], ...patch }])} placeholder="Select partner…" />
                                        )}
                                    </div>
                                    {error && <p className="text-sm text-red-700">{error}</p>}
                                    <div className="flex gap-2">
                                        <Button size="sm" onClick={() => save(p)} disabled={updatePair.isPending}>{updatePair.isPending ? 'Saving…' : 'Save'}</Button>
                                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex items-center gap-3">
                                    <PairName pair={p} className="flex-1 font-medium" />
                                    <span className="text-xs text-muted-foreground">
                                        {[p.player1_id, p.player2_id].filter(Boolean).length < (isDoubles ? 2 : 1) ? 'has guests (not rated) · ' : ''}
                                        {played}/{total} played
                                    </span>
                                    <Button size="sm" variant="ghost" onClick={() => start(p)}>
                                        <Pencil className="h-4 w-4" />
                                    </Button>
                                </div>
                            )}
                        </div>
                    );
                })}
                <p className="text-xs text-muted-foreground">Changing a player updates every match of that pair, including results already entered.</p>
            </CardContent>
        </Card>
    );
}
