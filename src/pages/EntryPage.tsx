import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { CalendarDays, MapPin, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/tournaments/RegisterForm';
import { formatEventDate } from '@/components/tournaments/TournamentViews';
import { fetchPublicEntry, withdrawPublicEntry } from '@/services/tournamentService';

/** One entry, opened with the private link its owner got when registering (no login). */
export default function EntryPage() {
    const { token = '' } = useParams<{ token: string }>();
    const queryClient = useQueryClient();
    const { data: entry, isLoading, error } = useQuery({ queryKey: ['publicEntry', token], queryFn: () => fetchPublicEntry(token), retry: false });
    const withdraw = useMutation({
        mutationFn: () => withdrawPublicEntry(token),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ['publicEntry', token] }),
    });

    if (isLoading) return <div className="grid min-h-screen place-items-center text-muted-foreground">Loading…</div>;
    if (error || !entry) {
        return (
            <div className="grid min-h-screen place-items-center p-6 text-center">
                <div className="space-y-2">
                    <p className="text-lg font-semibold">This link does not work</p>
                    <p className="text-sm text-muted-foreground">Check that you copied all of it, or ask the organiser.</p>
                </div>
            </div>
        );
    }
    const t = entry.tournament;
    const active = entry.status === 'pending' || entry.status === 'confirmed' || entry.status === 'waitlist';
    const text = entry.needs_partner && active ? 'The organiser is looking for a partner for you.'
        : entry.status === 'pending' ? 'The organiser has not confirmed your place yet.'
        : entry.status === 'waitlist' ? `The event is full.${entry.waitlist_position ? ` You are number ${entry.waitlist_position} on the waiting list.` : ''}`
        : entry.status === 'confirmed' ? 'You have a place.'
        : entry.status === 'withdrawn' ? 'You are no longer in this event.' : 'The organiser did not accept this entry.';

    return (
        <div className="min-h-screen bg-gray-50">
            <header className="bg-[#132d24] pt-[env(safe-area-inset-top)] text-white">
                <div className="mx-auto max-w-xl space-y-2 px-4 py-5">
                    <h1 className="text-2xl font-bold leading-tight"><Trophy className="-mt-1 mr-2 inline h-6 w-6 text-[#a3cf08]" />{t.name}</h1>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDate(t.event_date)}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                    </div>
                </div>
            </header>
            <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
                <section className="space-y-3 rounded-xl border bg-white p-5" data-testid="entry">
                    <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                            <p className="text-sm text-muted-foreground">{entry.event_name}</p>
                            <p className="text-lg font-semibold leading-snug">{[entry.player1_name, entry.player2_name].filter(Boolean).join(' & ')}</p>
                        </div>
                        <StatusPill status={entry.status} />
                    </div>
                    <p className="text-sm">{text}</p>
                    {active && entry.status !== 'waitlist' && (entry.fee || entry.registration_info) && (
                        <div className="rounded-md bg-[#a3cf08]/10 p-3 text-sm">
                            {entry.fee && <p><strong>Entry fee:</strong> {entry.fee} {entry.paid && <span className="font-medium text-green-700">(paid)</span>}</p>}
                            {entry.registration_info && !entry.paid && <p className="whitespace-pre-line">{entry.registration_info}</p>}
                        </div>
                    )}
                    {t.public_token && <Button asChild variant="outline"><Link to={`/t/${t.public_token}`}>Tournament page</Link></Button>}
                </section>
                {active && !entry.in_draw && (
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                        <p className="flex-1 text-muted-foreground">Cannot play? Withdraw so someone else gets the place.</p>
                        <Button variant="outline" size="sm" disabled={withdraw.isPending} onClick={() => window.confirm('Withdraw from this event? You lose your place.') && withdraw.mutate()}>
                            {withdraw.isPending ? 'Withdrawing…' : 'Withdraw'}
                        </Button>
                    </div>
                )}
                {active && entry.in_draw && <p className="text-sm text-muted-foreground">The draw is made. If you cannot play, tell the organiser.</p>}
                {withdraw.error && <p role="alert" className="text-sm text-red-700">{(withdraw.error as Error).message}</p>}
            </main>
        </div>
    );
}
