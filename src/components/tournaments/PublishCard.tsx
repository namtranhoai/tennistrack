import { Megaphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { TournamentActions } from '@/hooks/useTournaments';
import { eventPlaces, placesChanged } from '@/lib/tournament';
import { deadlineLabel } from '@/components/tournaments/RegisterForm';
import type { TournamentBundle } from '@/services/tournamentService';

/** Makes the final places official: they show as winners on the public page, and players are told. */
export default function PublishCard({ bundle, actions, onDone }: { bundle: TournamentBundle; actions: TournamentActions; onDone: (message: string) => void }) {
    const t = bundle.tournament;
    const drawn = bundle.events.filter(e => bundle.matches.some(m => m.event_id === e.id));
    if (!drawn.length) return null;
    const published = !!t.results_published_at;
    const state = drawn.map(e => ({ event: e, places: eventPlaces(e, bundle.pairs, bundle.matches) }));
    const ready = state.filter(s => s.places);
    const playing = state.filter(s => !s.places);
    const changed = published && state.some(s => placesChanged(s.event.results, s.places));
    if (!ready.length && !published) return null;

    const publish = () => actions.publish.mutate(
        // An event whose result was reopened loses its published places until it is finished again
        state.filter(s => s.places || s.event.results?.length).map(s => ({ event_id: s.event.id, places: s.places ?? [] })),
        { onSuccess: () => onDone(published ? 'Published results updated' : 'Results published') }
    );
    return (
        <section className="space-y-3 rounded-xl border bg-white p-4 print:hidden" data-testid="publish-card">
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[14rem] flex-1">
                    <h3 className="font-semibold">{published ? (changed ? 'Results changed since you published' : 'Results are published') : 'Ready to publish the results?'}</h3>
                    <p className="text-sm text-muted-foreground">
                        {published
                            ? changed ? 'Publish again so the official places match the scores.' : `Since ${deadlineLabel(t.results_published_at!)}.`
                            : `The winners show at the top of the ${t.public_token ? 'public page' : 'tournament'}, and the players with an account get a notification.`}
                    </p>
                    {playing.length > 0 && <p className="text-sm text-muted-foreground">Still being played: {playing.map(s => s.event.name).join(', ')}.</p>}
                </div>
                {(!published || changed) && (
                    <Button disabled={actions.publish.isPending} onClick={publish}><Megaphone className="mr-1 h-4 w-4" /> {published ? 'Publish again' : 'Publish results'}</Button>
                )}
                {published && (
                    <Button
                        variant="ghost" size="sm" disabled={actions.publish.isPending}
                        onClick={() => window.confirm('Take the official results back? Scores stay; only the winners at the top go away.') && actions.publish.mutate(null, { onSuccess: () => onDone('Results are no longer published') })}
                    >
                        Take back
                    </Button>
                )}
            </div>
            {actions.publish.error && <p role="alert" className="text-sm text-red-700">{actions.publish.error.message}</p>}
        </section>
    );
}
