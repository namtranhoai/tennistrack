import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TournamentActions, useUpdateTournament } from '@/hooks/useTournaments';
import { daysBetween, matchesToPlan, Plan, planSchedule } from '@/lib/tournament';
import { toISODate } from '@/lib/elo';
import { formatEventDate } from '@/components/tournaments/TournamentViews';
import type { TournamentBundle } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

/** Gives every match that is not played yet a day, a time and a court. */
export default function SchedulePlanner({ bundle, actions, onDone }: { bundle: TournamentBundle; actions: TournamentActions; onDone: (message: string) => void }) {
    const t = bundle.tournament;
    const update = useUpdateTournament();
    const waiting = bundle.matches.filter(m => m.status === 'scheduled');
    const noTime = waiting.filter(m => !m.scheduled_time).length;
    const [open, setOpen] = useState(false);
    const [start, setStart] = useState(t.start_time?.slice(0, 5) || '08:00');
    const [end, setEnd] = useState(t.day_end?.slice(0, 5) || '');
    const [courts, setCourts] = useState(t.courts || 1);
    const [rest, setRest] = useState(15);
    // Once play has begun, days that are over cannot be used any more
    const today = toISODate(new Date());
    const allDays = daysBetween(t.event_date, t.end_date);
    const [from, setFrom] = useState(t.status === 'in_progress' && allDays.includes(today) ? today : t.event_date);
    const [plan, setPlan] = useState<Plan | null>(null);
    const [error, setError] = useState<string | null>(null);

    if (!waiting.length) return null;
    const show = open || noTime === waiting.length;
    const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPlan(null); };

    const preview = () => {
        setError(null);
        if (!start) return setError(tr('Choose the time of the first match.'));
        if (end && end < start) return setError(tr('The last start must be after the first match.'));
        setPlan(planSchedule(matchesToPlan(bundle.events, bundle.pairs, bundle.matches), { days: allDays.filter(d => d >= from), start, end, courts, rest }));
    };
    const save = async () => {
        if (!plan) return;
        setError(null);
        try {
            await actions.saveSchedule.mutateAsync(plan.items);
            await update.mutateAsync({ id: t.id, patch: { courts, start_time: start, day_end: end || null } });
            setPlan(null);
            setOpen(false);
            onDone(tr('Schedule saved'));
        } catch (err) {
            setError((err as Error).message || tr('Could not save the schedule'));
        }
    };
    const busy = actions.saveSchedule.isPending || update.isPending;

    if (!show) {
        return (
            <div className="flex flex-wrap items-center gap-3 print:hidden">
                <p className={cn('flex-1 text-sm', noTime ? 'text-yellow-800' : 'text-muted-foreground')}>
                    {noTime ? tr('{noTime} {x} no time yet.', { noTime, x: noTime === 1 ? tr('match has') : tr('matches have') }) : tr('Tap a match to enter its score or change the time and court.')}
                </p>
                <Button size="sm" variant="outline" onClick={() => setOpen(true)}><CalendarClock className="mr-1 h-4 w-4" /> {tr('Plan times')}</Button>
            </div>
        );
    }

    const dayRows = plan ? [...new Set(plan.items.map(i => i.date))].sort().map(d => {
        const list = plan.items.filter(i => i.date === d).sort((a, b) => a.time.localeCompare(b.time));
        return { day: d, count: list.length, first: list[0].time, last: list[list.length - 1].time };
    }) : [];
    return (
        <section className="space-y-4 rounded-xl border bg-white p-4 print:hidden" data-testid="schedule-planner">
            <div>
                <h3 className="font-semibold">{tr('Plan times and courts')}</h3>
                <p className="text-sm text-muted-foreground">
                    {tr('For the {n} {x} not played yet, all events together. Nobody plays two matches at once, and every bracket match waits for the ones before it.', { n: waiting.length, x: waiting.length === 1 ? tr('match') : tr('matches') })}
                </p>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <label className="block space-y-1">
                    <span className="text-sm font-medium">{tr('First match')}</span>
                    <Input type="time" value={start} onChange={e => change(setStart)(e.target.value)} />
                </label>
                <label className="block space-y-1">
                    <span className="text-sm font-medium">{tr('Last start')} <span className="font-normal text-muted-foreground">{tr('(optional)')}</span></span>
                    <Input type="time" value={end} onChange={e => change(setEnd)(e.target.value)} />
                </label>
                <label className="block space-y-1">
                    <span className="text-sm font-medium">{tr('Courts')}</span>
                    <Input type="number" min={1} max={20} value={courts} onChange={e => change(setCourts)(Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 1)))} />
                </label>
                <label className="block space-y-1">
                    <span className="text-sm font-medium">{tr('Rest (minutes)')}</span>
                    <Input type="number" min={0} max={240} step={5} value={rest} onChange={e => change(setRest)(Math.min(240, Math.max(0, parseInt(e.target.value, 10) || 0)))} />
                </label>
                {allDays.length > 1 && (
                    <label className="col-span-2 block space-y-1">
                        <span className="text-sm font-medium">{tr('Starting on')}</span>
                        <select className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={from} onChange={e => change(setFrom)(e.target.value)}>
                            {allDays.map(d => <option key={d} value={d}>{formatEventDate(d)}</option>)}
                        </select>
                    </label>
                )}
            </div>
            <p className="text-xs text-muted-foreground">{tr('Match length comes from each event: {map}.', { map: bundle.events.map(e => tr('{name} {slot_minutes} min', { name: e.name, slot_minutes: e.slot_minutes })).join(', ') })}</p>
            {plan && (
                <div className="space-y-1 rounded-md bg-gray-50 p-3 text-sm" data-testid="plan-preview">
                    {dayRows.map(d => (
                        <p key={d.day}><strong>{formatEventDate(d.day)}:</strong> {tr('{count} {x}, first at {first}, last starts at {last}', { count: d.count, x: d.count === 1 ? tr('match') : tr('matches'), first: d.first, last: d.last })}</p>
                    ))}
                    {plan.late > 0 && (
                        <p className="font-medium text-red-700">
                            {tr('{late} {x} not fit before the end of the last day. Add courts or a day, start earlier, or shorten the rest.', { late: plan.late, x: plan.late === 1 ? tr('match does') : tr('matches do') })}
                        </p>
                    )}
                    {noTime < waiting.length && <p className="text-yellow-800">{tr('Saving replaces the times already set.')}</p>}
                </div>
            )}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                {open && <Button variant="ghost" onClick={() => { setOpen(false); setPlan(null); }}>{tr('Cancel')}</Button>}
                <Button variant={plan ? 'outline' : 'default'} onClick={preview} disabled={busy}>{plan ? tr('Plan again') : tr('Work out the times')}</Button>
                {plan && <Button onClick={save} disabled={busy}>{busy ? tr('Saving…') : tr('Save schedule')}</Button>}
            </div>
        </section>
    );
}
