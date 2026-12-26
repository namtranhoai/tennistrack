import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { CalendarDays, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SeriesForm } from '@/components/sessions/SeriesForm';
import { PastSessions } from '@/components/sessions/PastSessions';
import { SessionCard } from '@/components/sessions/SessionCard';
import { WEEKDAY_NAMES } from '@/components/sessions/weekdays';
import { useSessions, useStopSeries, type SessionSeries } from '@/hooks/useSessions';
import { useTeamRole } from '@/hooks/useTeamRole';

/** The weekly schedule, for admins to change. */
function WeeklySchedule({ series, onEdit }: { series: SessionSeries[]; onEdit: (s: SessionSeries) => void }) {
    const stop = useStopSeries();
    if (!series.length) return null;
    return (
        <section aria-labelledby="schedule-heading" className="space-y-2">
            <h2 id="schedule-heading" className="text-lg font-semibold">{tr('Weekly schedule')}</h2>
            {stop.isError && <p role="alert" className="text-sm text-red-600">{stop.error.message}</p>}
            <ul className="divide-y rounded-xl border bg-white">
                {series.map(s => (
                    <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{s.title}</p>
                            <p className="text-xs text-muted-foreground">
                                {[WEEKDAY_NAMES[s.weekday - 1], `${s.start_time}–${s.end_time}`, s.location, s.capacity && tr('{n} spots', { n: s.capacity })].filter(Boolean).join(' · ')}
                            </p>
                        </div>
                        <Button size="sm" variant="outline" className="gap-1.5" aria-label={tr('Change {name}', { name: s.title })} onClick={() => onEdit(s)}><Pencil className="h-4 w-4" /> {tr('Change')}</Button>
                        <Button
                            size="sm" variant="ghost" className="text-red-700" disabled={stop.isPending} aria-label={tr('Stop {name}', { name: s.title })}
                            onClick={() => window.confirm(tr('Stop "{name}"? All coming dates and their sign-ups are removed. This cannot be undone.', { name: s.title })) && stop.mutate(s.id)}
                        >
                            {tr('Stop')}
                        </Button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

export default function SessionsPage() {
    const { isAdmin } = useTeamRole();
    const { data, isLoading, error } = useSessions();
    const [editing, setEditing] = useState<SessionSeries | 'new' | null>(null);

    return (
        <div className="mx-auto max-w-3xl space-y-6 pb-12">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl"><CalendarDays className="h-7 w-7 text-[#a3cf08]" /> {tr('Club sessions')}</h1>
                    <p className="text-sm text-muted-foreground">{tr('Say if you are coming, so everyone knows how many will play.')}</p>
                </div>
                {isAdmin && !editing && <Button className="w-full sm:w-auto" onClick={() => setEditing('new')}><Plus className="mr-2 h-4 w-4" /> {tr('New weekly session')}</Button>}
            </div>

            {editing && <SeriesForm key={editing === 'new' ? 'new' : editing.id} series={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}

            {isLoading && <p className="text-muted-foreground">{tr('Loading…')}</p>}
            {error && !data && <p role="alert" className="text-sm text-red-600">{error.message}</p>}

            {data && (
                <>
                    {isAdmin && <WeeklySchedule series={data.series} onEdit={s => { setEditing(s); window.scrollTo({ top: 0 }); }} />}
                    <section aria-labelledby="coming-heading" className="space-y-3">
                        <h2 id="coming-heading" className="text-lg font-semibold">{tr('Next 4 weeks')}</h2>
                        {data.sessions.length === 0 && (
                            <p className="rounded-xl border bg-white px-4 py-8 text-center text-sm text-muted-foreground">
                                {isAdmin ? tr('No sessions planned. Add the days your club plays every week.') : tr('No sessions planned. A team admin can add them.')}
                            </p>
                        )}
                        {data.sessions.map(s => <SessionCard key={s.id} session={s} me={data.me} isAdmin={isAdmin} />)}
                    </section>
                    <PastSessions isAdmin={isAdmin} />
                </>
            )}
        </div>
    );
}
