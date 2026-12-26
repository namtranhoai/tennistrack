import { tr } from '@/lib/i18n';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePlayers } from '@/hooks/usePlayers';
import { useMarkPresent, type ClubSession } from '@/hooks/useSessions';
import { cn } from '@/lib/utils';

/** Admins tap who is there. People who did not sign up can be added. */
export function Attendance({ session: s }: { session: ClubSession }) {
    const { data: players = [] } = usePlayers();
    const mark = useMarkPresent();
    const signedUp = [...s.going, ...s.waiting];
    const present = new Set(s.present);
    const listed = new Set(signedUp.map(p => p.player_id));
    const absent = s.going.filter(p => !present.has(p.player_id)).map(p => p.player_id);
    const heading = `attendance-${s.id}`;

    return (
        <section aria-labelledby={heading} className="space-y-2 border-t pt-3">
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
                <h4 id={heading} className="font-semibold">{tr('Attendance')} <span className="font-normal tabular-nums text-muted-foreground">{tr('{n} of {total} present', { n: present.size, total: signedUp.length })}</span></h4>
                {absent.length > 1 && (
                    <Button type="button" size="sm" variant="ghost" disabled={mark.isPending} onClick={() => mark.mutate({ id: s.id, playerIds: absent, present: true })}>
                        {tr('Everyone is here')}
                    </Button>
                )}
            </div>
            {signedUp.length > 0 && (
                <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {signedUp.map(p => {
                        const here = present.has(p.player_id);
                        return (
                            <li key={p.player_id}>
                                <button
                                    type="button"
                                    aria-pressed={here}
                                    disabled={mark.isPending}
                                    onClick={() => mark.mutate({ id: s.id, playerIds: [p.player_id], present: !here })}
                                    className={cn('flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-sm', here ? 'border-[#7fa106] bg-[#a3cf08]/15 font-medium' : 'bg-white text-gray-600')}
                                >
                                    <span className={cn('grid h-5 w-5 shrink-0 place-content-center rounded border', here ? 'border-[#132d24] bg-[#132d24] text-white' : 'border-gray-300')}>
                                        {here && <Check className="h-3.5 w-3.5" />}
                                    </span>
                                    <span className="min-w-0 break-words">{p.name}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
            <select
                aria-label={tr('Came without signing up')}
                value=""
                disabled={mark.isPending}
                onChange={e => mark.mutate({ id: s.id, playerIds: [Number(e.target.value)], present: true })}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm sm:w-64"
            >
                <option value="">{tr('Came without signing up')}…</option>
                {players.filter(p => !listed.has(p.player_id)).map(p => <option key={p.player_id} value={p.player_id}>{p.full_name}</option>)}
            </select>
            {mark.isError && <p role="alert" className="text-sm text-red-600">{mark.error.message}</p>}
        </section>
    );
}
