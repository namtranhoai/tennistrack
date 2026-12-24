import { tr } from '@/lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronsRight, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import MatchEditor from '@/components/tournaments/MatchEditor';
import { bothKnown, eventOf, PairName } from '@/components/tournaments/TournamentViews';
import type { TournamentActions } from '@/hooks/useTournaments';
import { entryPeople, matchStageLabel, pairLabel, timeLabel } from '@/lib/tournament';
import type { TournamentBundle, TournamentMatch, TournamentPair } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** Tournament day: who is on which court, who goes on next, who has arrived. */
export default function RunTab({ bundle, actions, onDone }: { bundle: TournamentBundle; actions: TournamentActions; onDone: (message: string) => void }) {
    const [scoring, setScoring] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [, tick] = useState(0);
    // Minutes on court keep counting
    useEffect(() => {
        const i = setInterval(() => tick(n => n + 1), 30_000);
        return () => clearInterval(i);
    }, []);

    const pairById = useMemo(() => new Map(bundle.pairs.map(p => [p.id, p])), [bundle.pairs]);
    const playing = bundle.matches.filter(m => m.status === 'in_progress');
    const open = bundle.matches.filter(m => m.status === 'scheduled');
    const queue = open.filter(bothKnown);
    const waiting = open.length - queue.length;

    const numbered = Array.from({ length: Math.max(1, bundle.tournament.courts || 1) }, (_, i) => String(i + 1));
    const courts = [...new Set([...numbered, ...playing.map(m => m.court || '?'), ...open.map(m => m.court).filter((c): c is string => !!c)])];
    const onCourt = new Map(playing.map(m => [m.court || '?', m]));
    const free = courts.filter(c => !onCourt.has(c));

    const sides = (m: TournamentMatch) => [pairById.get(m.pair_a_id ?? -1), pairById.get(m.pair_b_id ?? -1)];
    const people = (m: TournamentMatch) => sides(m).flatMap(entryPeople);
    const busyCourt = new Map(playing.flatMap(m => people(m).map(k => [k, m.court || '?'] as const)));
    /** Why a match cannot start right now */
    const conflict = (m: TournamentMatch) => {
        const courtNo = people(m).map(k => busyCourt.get(k)).find(Boolean);
        return courtNo ? tr('A player is still on court {courtNo}', { courtNo }) : null;
    };
    const checkInUsed = bundle.pairs.some(p => p.checked_in_at);
    // Someone who checked in for another event, or has already played, is here too
    const arrived = new Set([
        ...bundle.pairs.filter(p => p.checked_in_at).flatMap(entryPeople),
        ...bundle.matches.filter(m => m.status === 'in_progress' || (m.status === 'completed' && m.result_type === 'normal')).flatMap(people),
    ]);
    const absent = (m: TournamentMatch) => (checkInUsed ? sides(m).filter((p): p is TournamentPair => !!p && !p.checked_in_at && !entryPeople(p).every(k => arrived.has(k))) : []);

    // Each free court gets a different suggestion: its own planned match first, then the next in line
    const suggestion = new Map<string, TournamentMatch>();
    const reserved = new Set<string>();
    const used = new Set<number>();
    const ready = (m: TournamentMatch) => !used.has(m.match_id) && !conflict(m) && !people(m).some(k => reserved.has(k));
    for (const c of free) {
        const first = queue.find(ready);
        const own = queue.find(m => m.court === c && ready(m));
        // A planned match only goes first if it is not a later time slot than the one at the head of the queue
        const pick = own && first && own.match_date === first.match_date && (own.scheduled_time ?? '') <= (first.scheduled_time ?? '') ? own : first;
        if (!pick) continue;
        suggestion.set(c, pick);
        used.add(pick.match_id);
        people(pick).forEach(k => reserved.add(k));
    }

    const call = (m: TournamentMatch, court: string | null) => {
        setError(null);
        actions.callMatch.mutate({ matchId: m.match_id, court }, {
            onSuccess: () => onDone(court ? tr('Match {match_no} called to court {court}', { match_no: m.match_no, court }) : tr('Match {match_no} is back in the queue', { match_no: m.match_no })),
            onError: (e: Error) => setError(e.message),
        });
    };
    const what = (m: TournamentMatch) => [bundle.events.length > 1 && eventOf(bundle, m)?.name, matchStageLabel(m, bundle.matches)].filter(Boolean).join(' · ');
    const names = (m: TournamentMatch) => {
        const [a, b] = sides(m);
        return (
            <div className="text-sm font-medium leading-snug">
                <PairName pair={a} />
                <span className="mx-1 text-xs font-normal text-muted-foreground">{tr('vs')}</span>
                <PairName pair={b} />
            </div>
        );
    };
    const elapsed = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));

    if (!bundle.matches.length) {
        return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('Make the draw first. Then you run the day from here.')}</p>;
    }
    return (
        <div className="space-y-6">
            {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

            <section className="space-y-2">
                <h3 className="font-semibold">{tr('Courts')}</h3>
                <div className="grid items-start gap-3 sm:grid-cols-2">
                    {courts.map(c => {
                        const m = onCourt.get(c);
                        const next = suggestion.get(c);
                        return (
                            <div key={c} className={cn('overflow-hidden rounded-xl border bg-white', m && 'border-green-400')} data-testid={`court-${c}`}>
                                <div className={cn('flex items-center justify-between px-3 py-2 text-sm', m ? 'bg-green-50 text-green-900' : 'bg-gray-50 text-muted-foreground')}>
                                    <span className="font-semibold">{tr('Court {c}', { c })}</span>
                                    <span className="text-xs">{m ? tr('Playing{x}', { x: m.started_at ? tr(' · {elapsed} min', { elapsed: elapsed(m.started_at) }) : '' }) : tr('Free')}</span>
                                </div>
                                {m ? (
                                    <>
                                        <div className="space-y-3 p-3">
                                            <p className="text-xs text-muted-foreground">{tr('Match {match_no} · {what}', { match_no: m.match_no, what: what(m) })}</p>
                                            {names(m)}
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Button size="sm" onClick={() => setScoring(scoring === m.match_id ? null : m.match_id)}>{tr('Enter result')}</Button>
                                                <Button size="sm" variant="ghost" disabled={actions.callMatch.isPending} onClick={() => call(m, null)}><Undo2 className="mr-1 h-4 w-4" /> {tr('Back to queue')}</Button>
                                                <Link className="text-xs text-muted-foreground underline" to={`/dashboard/live/${m.match_id}`}>{tr('Score live')}</Link>
                                            </div>
                                        </div>
                                        {scoring === m.match_id && (
                                            <MatchEditor bundle={bundle} match={m} onDone={message => { setScoring(null); if (message) onDone(message); }} />
                                        )}
                                    </>
                                ) : next ? (
                                    <div className="space-y-3 p-3">
                                        <p className="text-xs text-muted-foreground">{tr('Next: match {match_no} · {filter}', { match_no: next.match_no, filter: [timeLabel(next.scheduled_time), what(next)].filter(Boolean).join(' · ') })}</p>
                                        {names(next)}
                                        <Absent list={absent(next)} />
                                        <Button size="sm" disabled={actions.callMatch.isPending} onClick={() => call(next, c)}>{tr('Call to court {c}', { c })}</Button>
                                    </div>
                                ) : (
                                    <p className="p-3 text-sm text-muted-foreground">{open.length ? tr('No match is ready for this court.') : tr('No matches left.')}</p>
                                )}
                            </div>
                        );
                    })}
                </div>
            </section>

            {queue.length > 0 && (
                <section className="space-y-2">
                    <h3 className="font-semibold">{tr('Queue ({n})', { n: queue.length })}</h3>
                    <ul className="divide-y rounded-xl border bg-white" data-testid="queue">
                        {queue.map(m => {
                            const blocked = conflict(m);
                            return (
                                <li key={m.match_id}>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                                        <div className="min-w-[14rem] flex-1 space-y-0.5">
                                            <p className="text-xs text-muted-foreground">
                                                {[timeLabel(m.scheduled_time), tr('Match {match_no}', { match_no: m.match_no }), m.court && tr('Court {court}', { court: m.court }), what(m)].filter(Boolean).join(' · ')}
                                            </p>
                                            {names(m)}
                                            {blocked && <p className="text-xs text-yellow-800">{blocked}</p>}
                                            <Absent list={absent(m)} />
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {!blocked && free.length > 0 && (
                                                <select
                                                    aria-label={tr('Send match {match_no} to a court', { match_no: m.match_no })} value="" disabled={actions.callMatch.isPending}
                                                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                                                    onChange={e => e.target.value && call(m, e.target.value)}
                                                >
                                                    <option value="">{tr('Call to…')}</option>
                                                    {free.map(c => <option key={c} value={c}>{tr('Court {c}', { c })}</option>)}
                                                </select>
                                            )}
                                            <Button size="sm" variant="ghost" onClick={() => setScoring(scoring === m.match_id ? null : m.match_id)}>{tr('Result')}</Button>
                                        </div>
                                    </div>
                                    {scoring === m.match_id && (
                                        <MatchEditor bundle={bundle} match={m} onDone={message => { setScoring(null); if (message) onDone(message); }} />
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}
            {waiting > 0 && <p className="text-sm text-muted-foreground">{tr('{waiting} more {x} for earlier results.', { waiting, x: waiting === 1 ? tr('match waits') : tr('matches wait') })}</p>}

            <ShiftTimes bundle={bundle} actions={actions} onDone={onDone} />
            <CheckIn bundle={bundle} actions={actions} />
        </div>
    );
}

function Absent({ list }: { list: TournamentPair[] }) {
    if (!list.length) return null;
    return (
        <p className="flex items-start gap-1 text-xs text-yellow-800">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" /> {tr('Not checked in: {map}', { map: list.map(p => pairLabel(p)).join('; ') })}
        </p>
    );
}

/** Rain, long matches: moves everything still to be played on one day. */
function ShiftTimes({ bundle, actions, onDone }: { bundle: TournamentBundle; actions: TournamentActions; onDone: (m: string) => void }) {
    const [minutes, setMinutes] = useState(15);
    const [error, setError] = useState<string | null>(null);
    const timed = bundle.matches.filter(m => m.status === 'scheduled' && m.scheduled_time && m.match_date);
    if (!timed.length) return null;
    const day = timed.reduce((d, m) => (m.match_date! < d ? m.match_date! : d), timed[0].match_date!);
    const list = timed.filter(m => m.match_date === day);

    const shift = (by: number) => {
        setError(null);
        const moved = list.map(m => ({ id: m.match_id, date: day, court: m.court, at: toMinutes(m.scheduled_time!) + by }));
        if (moved.some(m => m.at < 0 || m.at >= 24 * 60)) return setError(tr('Some matches would move to another day. Use "Plan times" on the Schedule tab instead.'));
        actions.saveSchedule.mutate(moved.map(m => ({ id: m.id, date: m.date, court: m.court, time: toTime(m.at) })), {
            onSuccess: () => onDone(tr('{n} matches moved {abs} minutes {x}', { n: list.length, abs: Math.abs(by), x: by > 0 ? tr('later') : tr('earlier') })),
            onError: (e: Error) => setError(e.message),
        });
    };
    return (
        <section className="space-y-2 rounded-xl border bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-[12rem] flex-1 text-sm"><span className="font-semibold">{tr('Running late?')}</span> {tr('Move the {n} {x} left that day.', { n: list.length, x: list.length === 1 ? tr('match') : tr('matches') })}</p>
                <Input type="number" aria-label={tr('Minutes to move')} min={5} max={600} step={5} className="h-9 w-20" value={minutes} onChange={e => setMinutes(Math.min(600, Math.max(0, parseInt(e.target.value, 10) || 0)))} />
                <Button size="sm" variant="outline" disabled={!minutes || actions.saveSchedule.isPending} onClick={() => shift(-minutes)}>{tr('Earlier')}</Button>
                <Button size="sm" variant="outline" disabled={!minutes || actions.saveSchedule.isPending} onClick={() => shift(minutes)}><ChevronsRight className="mr-1 h-4 w-4" /> {tr('Later')}</Button>
            </div>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </section>
    );
}

function CheckIn({ bundle, actions }: { bundle: TournamentBundle; actions: TournamentActions }) {
    const [search, setSearch] = useState('');
    // Ticks show at once; the list from the server replaces them when it arrives
    const [ticks, setTicks] = useState<Map<number, boolean>>(new Map());
    const [error, setError] = useState<string | null>(null);
    useEffect(() => setTicks(new Map()), [bundle.pairs]);
    const isHere = (p: TournamentPair) => ticks.get(p.id) ?? !!p.checked_in_at;
    const tick = (p: TournamentPair, checked_in: boolean) => {
        setError(null);
        setTicks(prev => new Map(prev).set(p.id, checked_in));
        actions.patchEntry.mutateAsync({ pairId: p.id, patch: { checked_in } }).catch((e: Error) => {
            setTicks(prev => { const next = new Map(prev); next.delete(p.id); return next; });
            setError(e.message);
        });
    };
    const all = bundle.pairs.filter(p => p.status === 'confirmed');
    const here = all.filter(isHere).length;
    const [open, setOpen] = useState(here < all.length);
    if (!all.length) return null;
    const term = search.trim().toLowerCase();
    const list = all.filter(p => !term || pairLabel(p).toLowerCase().includes(term));
    return (
        <section className="space-y-3 rounded-xl border bg-white p-4" data-testid="check-in">
            <div className="flex items-center gap-3">
                <p className="flex-1 text-sm"><span className="font-semibold">{tr('Check-in:')}</span> {tr('{here} of {n} here', { here, n: all.length })}</p>
                <Button size="sm" variant="ghost" onClick={() => setOpen(v => !v)}>{open ? tr('Hide') : tr('Show')}</Button>
            </div>
            {open && (
                <>
                    {all.length > 8 && <Input placeholder={tr('Find a player')} aria-label={tr('Find a player to check in')} value={search} onChange={e => setSearch(e.target.value)} />}
                    <div className="grid gap-x-6 sm:grid-cols-2">
                        {list.map(p => (
                            <label key={p.id} className="flex cursor-pointer items-center gap-3 border-b py-2.5 text-sm">
                                <input
                                    type="checkbox" className="h-5 w-5 shrink-0" checked={isHere(p)}
                                    onChange={e => tick(p, e.target.checked)}
                                />
                                <span className="min-w-0 flex-1 leading-snug">
                                    {pairLabel(p)}
                                    {bundle.events.length > 1 && <span className="block text-xs text-muted-foreground">{bundle.events.find(e => e.id === p.event_id)?.name}</span>}
                                </span>
                            </label>
                        ))}
                    </div>
                    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                </>
            )}
        </section>
    );
}
