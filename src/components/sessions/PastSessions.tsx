import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { usePastSessions, type ClubSession } from '@/hooks/useSessions';
import { cn } from '@/lib/utils';
import { SessionCard } from './SessionCard';

/** How often everyone came, over the sessions where attendance was taken. */
function AttendanceCount({ sessions }: { sessions: ClubSession[] }) {
    const taken = sessions.filter(s => s.present.length > 0);
    if (!taken.length) return null;
    const people = new Map<number, { name: string; times: number }>();
    for (const s of taken) {
        for (const { player_id, name } of [...s.going, ...s.waiting]) {
            if (s.present.includes(player_id)) people.set(player_id, { name, times: (people.get(player_id)?.times ?? 0) + 1 });
        }
    }
    const list = [...people].sort(([, a], [, b]) => b.times - a.times || a.name.localeCompare(b.name));
    return (
        <div className="rounded-xl border bg-white p-4">
            <h3 className="font-semibold">{tr('Who came most')}</h3>
            <p className="text-xs text-muted-foreground">{tr('Sessions with attendance taken: {n}', { n: taken.length })}</p>
            <ol className="mt-2 grid gap-x-6 sm:grid-cols-2">
                {list.map(([id, p]) => (
                    <li key={id} className="flex justify-between gap-3 border-b py-1.5 text-sm last:border-0">
                        <span className="min-w-0 break-words">{p.name}</span>
                        <span className="shrink-0 tabular-nums">{p.times}/{taken.length}</span>
                    </li>
                ))}
            </ol>
        </div>
    );
}

/** Loaded when opened. */
export function PastSessions({ isAdmin }: { isAdmin: boolean }) {
    const [open, setOpen] = useState(false);
    const { data, isLoading, error } = usePastSessions(open);
    return (
        <section aria-labelledby="past-heading" className="space-y-3">
            <h2 id="past-heading">
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-11 items-center gap-1 text-lg font-semibold">
                    {tr('Last 12 weeks')} <ChevronDown className={cn('h-5 w-5 transition-transform', open && 'rotate-180')} />
                </button>
            </h2>
            {open && (
                <>
                    {isLoading && <p className="text-muted-foreground">{tr('Loading…')}</p>}
                    {error && !data && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
                    {data?.sessions.length === 0 && <p className="text-sm text-muted-foreground">{tr('No sessions held yet.')}</p>}
                    {data && <AttendanceCount sessions={data.sessions} />}
                    {data?.sessions.map(s => <SessionCard key={s.id} session={s} me={data.me} isAdmin={isAdmin} past />)}
                </>
            )}
        </section>
    );
}
