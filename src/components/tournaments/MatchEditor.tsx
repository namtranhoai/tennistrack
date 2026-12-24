import { tr } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useClearResult, useRecordResult, useUpdateMatchSlot } from '@/hooks/useTournaments';
import {
    formatSets,
    matchWinner,
    normalizeScoring,
    pairLabel,
    parseScoreLine,
    sideSource,
    validateScore,
} from '@/lib/tournament';
import { bothKnown, eventOf } from '@/components/tournaments/TournamentViews';
import type { ResultType, TournamentBundle, TournamentMatch } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

/** Score / slot editor for one tournament match. */
export default function MatchEditor({
    bundle,
    match,
    onDone,
}: {
    bundle: TournamentBundle;
    match: TournamentMatch;
    onDone: (message?: string) => void;
}) {
    const scoring = normalizeScoring((eventOf(bundle, match) ?? bundle.tournament).scoring);
    const known = bothKnown(match);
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
    const [date, setDate] = useState(match.match_date || bundle.tournament.event_date);
    // How the match ended: played out, stopped midway, or one side never came
    const [ending, setEnding] = useState<ResultType>(match.result_type ?? 'normal');
    const [error, setError] = useState<string | null>(null);

    const parsed = useMemo(() => parseScoreLine(score), [score]);
    const check = useMemo(() => (parsed.error ? null : validateScore(parsed.sets, scoring)), [parsed, scoring]);
    const winner = ending === 'normal' ? check?.winner ?? manualWinner : manualWinner;
    const hasResult = known && (ending !== 'normal' || !!score.trim());
    const scoreLooksOff = ending === 'normal' && !!check && check.problems.length > 0;

    const busy = recordResult.isPending || clearResult.isPending || updateSlot.isPending;
    const slotChanged = time !== (match.scheduled_time?.slice(0, 5) || '') || court !== (match.court || '') ||
        date !== (match.match_date || bundle.tournament.event_date);

    const save = async () => {
        setError(null);
        try {
            if (slotChanged) {
                await updateSlot.mutateAsync({ matchId: match.match_id, patch: { match_date: date, scheduled_time: time || null, court: court.trim() || null } });
            }
            let warning: string | null = null;
            if (hasResult) {
                if (ending !== 'walkover' && parsed.error) throw new Error(parsed.error);
                if (!winner) throw new Error(tr('Choose the winner.'));
                warning = await recordResult.mutateAsync({
                    tournamentId: bundle.tournament.id, matchId: match.match_id, sets: ending === 'walkover' ? [] : parsed.sets, winner, resultType: ending,
                });
            }
            if (warning) return setError(warning);
            onDone(hasResult ? tr('Match {match_no}: result saved', { match_no: match.match_no }) : tr('Time and court saved'));
        } catch (err: any) {
            setError(err?.message || tr('Could not save'));
        }
    };

    const clear = () => {
        if (!window.confirm(tr('Remove this result? The match goes back to "not played" and Elo is recalculated.'))) return;
        clearResult.mutate({ tournamentId: bundle.tournament.id, matchId: match.match_id }, { onSuccess: warning => (warning ? setError(warning) : onDone(tr('Result removed'))), onError: (e: any) => setError(e?.message) });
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
    const [showSlot, setShowSlot] = useState(!known);
    const name = (side: 'A' | 'B') => {
        const pair = side === 'A' ? pairA : pairB;
        return pair ? pairLabel(pair) : sideSource(match, side, bundle.matches) ?? tr('Side {side}', { side });
    };

    return (
        <div className="border-t bg-gray-50 p-3 space-y-3 print:hidden" onClick={e => e.stopPropagation()}>
            {!known && <p className="text-sm text-muted-foreground">{tr('Both sides must be known before a score can be entered.')}</p>}
            {known && (
                <div className="flex flex-wrap gap-2" role="group" aria-label={tr('How the match ended')}>
                    {([['normal', tr('Played')], ['retired', tr('Retired')], ['walkover', tr('Walkover')]] as const).map(([value, label]) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={ending === value}
                            onClick={() => { setEnding(value); if (value !== 'normal') setManualWinner(null); }}
                            className={cn('rounded-full border px-3 py-1.5 text-xs font-medium', ending === value ? 'border-[#132d24] bg-[#132d24] text-white' : 'bg-white')}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            )}
            {known && ending !== 'walkover' && (
            <>
            {([['A', pairA], ['B', pairB]] as const).map(([side, pair]) => (
                <div key={side} className="space-y-1">
                    <p className="text-xs font-medium text-gray-700">
                        {tr('{x} won{x2}:', { x: pair ? pairLabel(pair) : tr('Side {side}', { side }), x2: oneSet ? '' : tr(' a set') })}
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
                <label className="text-xs font-medium">{tr('Or type the score ({name} first)', { name: name('A') })}</label>
                <div className="flex gap-2">
                    <Input
                        inputMode="numeric"
                        aria-label={tr('Score')}
                        placeholder={oneSet ? `${g}-4` : `${g}-4 3-${g} 10-8`}
                        value={score}
                        onChange={e => setScore(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && save()}
                    />
                    {score && (
                        <Button type="button" variant="ghost" className="shrink-0" onClick={() => { setScore(''); setManualWinner(null); }}>
                            {tr('Clear')}
                        </Button>
                    )}
                </div>
            </div>

            </>
            )}
            {ending !== 'walkover' && parsed.error && <p className="text-xs text-red-700">{parsed.error}</p>}
            {scoreLooksOff && score.trim() && (
                <p className="text-xs text-yellow-800">
                    {check!.problems[0]} {check!.winner ? '' : tr('Choose the winner below if the match ended early (time limit), or use Retired above.')}
                </p>
            )}

            {hasResult && ending !== 'normal' && (
                <p className="text-xs text-muted-foreground">
                    {ending === 'walkover' ? tr('One side did not play. The other wins without a score, and Elo does not change.') : tr('Enter the score when play stopped, then choose who goes on.')}
                </p>
            )}
            {hasResult && (ending === 'walkover' || !parsed.error) && (ending === 'normal' && check?.winner ? (
                <p className="text-sm">
                    {tr('Winner:')} <strong>{(check.winner === 'A' ? pairA : pairB) ? pairLabel((check.winner === 'A' ? pairA : pairB)!) : tr('Side {winner}', { winner: check.winner })}</strong>
                </p>
            ) : (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-xs text-muted-foreground">{tr('Winner:')}</span>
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
                            {pair ? pairLabel(pair) : tr('Side {side}', { side })}
                        </button>
                    ))}
                </div>
            ))}

            {showSlot || slotChanged ? (
                <div className="grid grid-cols-2 gap-3 sm:max-w-md sm:grid-cols-3">
                    <div className="space-y-1">
                        <label className="text-xs font-medium">{tr('Date')}</label>
                        <Input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs font-medium">{tr('Time')}</label>
                        <Input type="time" value={time} onChange={e => setTime(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs font-medium">{tr('Court')}</label>
                        <Input value={court} onChange={e => setCourt(e.target.value)} />
                    </div>
                </div>
            ) : (
                <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setShowSlot(true)}>
                    {tr('Change time or court')}
                </button>
            )}

            {error && <p className="text-sm text-red-700">{error}</p>}

            <div className="flex flex-wrap items-center gap-2">
                <Button className="flex-1 sm:flex-none sm:min-w-[9rem]" onClick={save} disabled={busy || (!hasResult && !slotChanged) || (hasResult && ((ending !== 'walkover' && !!parsed.error) || !winner))}>
                    {busy ? tr('Saving…') : match.status === 'completed' ? tr('Update result') : hasResult ? tr('Save result') : tr('Save time')}
                </Button>
                <Button variant="ghost" onClick={() => onDone()}>{tr('Cancel')}</Button>
            </div>
            <div className="flex items-center gap-3 text-xs">
                <Link to={`/dashboard/matches/${match.match_id}`} className="text-muted-foreground underline">
                    {tr('Match page')}
                </Link>
                {match.status === 'completed' && (
                    <button type="button" className="ml-auto text-red-600 underline disabled:opacity-50" onClick={clear} disabled={busy}>
                        {tr('Remove result')}
                    </button>
                )}
            </div>
        </div>
    );
}
