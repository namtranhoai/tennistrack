import { LanguageSelect } from '@/components/layout/LanguageSelect';
import { dateLocale, tr } from '@/lib/i18n';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { CalendarDays, MapPin, RefreshCw, Trophy } from 'lucide-react';
import { usePublicTournament } from '@/hooks/useTournaments';
import { describeScoring, normalizeScoring } from '@/lib/tournament';
import { registerPublic } from '@/services/tournamentService';
import { EntryList } from '@/components/tournaments/EntriesTab';
import RegisterForm, { deadlineLabel, registrationState } from '@/components/tournaments/RegisterForm';
import { EventChips, EventResults, formatEventDates, Podium, ScheduleList, UpNextCard } from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';
import { hasInfo, PosterImage, TournamentInfoView } from '@/components/tournaments/TournamentInfo';

type PublicTab = 'register' | 'schedule' | 'results' | 'entries' | 'info';

/** For anyone with the share link (no login): sign up, then follow the schedule and results. */
export default function PublicTournamentPage() {
    const { token } = useParams<{ token: string }>();
    const { data: bundle, isLoading, error, dataUpdatedAt, refetch, isFetching } = usePublicTournament(token);
    const [params, setParams] = useSearchParams();
    const setTab = (tab: PublicTab) => setParams({ tab }, { replace: true });
    const [chosenEvent, setEvent] = useState<number | null>(null);
    const name = bundle?.tournament.name;

    // Browser tab title (link previews get theirs from the server, see deploy/nginx.conf)
    useEffect(() => {
        if (!name) return;
        const before = document.title;
        document.title = `${name} · TennisTrack`;
        return () => { document.title = before; };
    }, [name]);

    if (isLoading) return <div className="min-h-screen grid place-items-center text-muted-foreground">{tr('Loading…')}</div>;
    if (error || !bundle) {
        return (
            <div className="min-h-screen grid place-items-center p-6 text-center">
                <div className="space-y-2">
                    <p className="text-lg font-semibold">{tr('This link does not work')}</p>
                    <p className="text-sm text-muted-foreground">{tr('The organiser may have turned it off. Ask them for a new link.')}</p>
                </div>
            </div>
        );
    }

    const t = bundle.tournament;
    const done = bundle.matches.filter(m => m.status === 'completed').length;

    const event = bundle.events.find(e => e.id === chosenEvent) ?? bundle.events[0];
    const canRegister = registrationState(t, bundle.events) === 'open';
    const drawn = bundle.matches.length > 0;
    const podium = t.results_published_at ? bundle.events.filter(e => e.results?.length).map(e => ({ name: e.name, places: e.results! })) : [];
    const chips = bundle.events.length > 1 && event && <EventChips events={bundle.events} value={event.id} onChange={setEvent} />;

    const withInfo = hasInfo({ ...t, poster_url: null }); // the poster is already in the header
    const tabs = ([canRegister && 'register', drawn && 'schedule', drawn && 'results', 'entries', withInfo && 'info'] as (PublicTab | false)[]).filter((x): x is PublicTab => !!x);
    // Without a choice: sign up, then the schedule, then the final results
    const tab: PublicTab = tabs.find(x => x === params.get('tab')) ?? (!drawn ? tabs[0] : done === bundle.matches.length ? 'results' : 'schedule');
    const pct = bundle.matches.length ? (done / bundle.matches.length) * 100 : 0;

    return (
        <div className="min-h-screen bg-gray-50">
            <header className="bg-[#132d24] text-white pt-[env(safe-area-inset-top)]">
                <div className="max-w-3xl mx-auto px-4 py-5 space-y-2">
                    {t.poster_url && <PosterImage url={t.poster_url} alt={tr('Poster: {name}', { name: t.name })} className="mb-3 rounded-lg bg-black/20 [&_img]:max-h-[45vh]" />}
                    <h1 className="text-2xl font-bold leading-tight">
                        <Trophy className="inline h-6 w-6 mr-2 -mt-1 text-[#a3cf08]" />{t.name}
                    </h1>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDates(t)}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                        {bundle.events.length === 1 && <span>{describeScoring(normalizeScoring(bundle.events[0].scoring))}</span>}
                    </div>
                    {t.notes && <p className="rounded-md bg-white/10 px-3 py-2 text-sm text-white/90">{t.notes}</p>}
                    {canRegister && t.registration_deadline && <p className="text-sm text-[#a3cf08]">{tr('Register by {deadlineLabel}', { deadlineLabel: deadlineLabel(t.registration_deadline) })}</p>}
                    <div className={cn('pt-1', !drawn && 'hidden')}>
                        <div className="flex justify-between text-xs text-white/70">
                            <span>{tr('{done} of {n} matches played', { done, n: bundle.matches.length })}</span>
                            <button onClick={() => refetch()} className="inline-flex items-center gap-1" title={tr('Updates every 30 seconds')}>
                                <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
                                {new Date(dataUpdatedAt).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' })}
                            </button>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15">
                            <div className="h-full rounded-full bg-[#a3cf08]" style={{ width: `${pct}%` }} />
                        </div>
                    </div>
                </div>
            </header>

            <div className="sticky top-0 z-10 bg-gray-50/95 backdrop-blur">
                <div className="max-w-3xl mx-auto px-4 py-2">
                    <div className={'flex gap-1 overflow-x-auto rounded-lg bg-gray-200/70 p-1 no-scrollbar'}>
                        {tabs.map(key => (
                            <button
                                key={key}
                                onClick={() => setTab(key)}
                                aria-current={tab === key ? 'page' : undefined}
                                className={cn(
                                    'flex-1 shrink-0 rounded-md px-1.5 py-2 text-[13px] sm:px-2.5 sm:text-sm font-medium capitalize transition-colors',
                                    tab === key ? 'bg-white text-[#132d24] shadow-sm' : 'text-gray-600'
                                )}
                            >
                                {tr(key)}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <main className="max-w-3xl mx-auto px-4 pb-10 pt-2 space-y-4">
                {podium.length > 0 && <Podium events={podium} pairs={bundle.pairs} />}
                {tab === 'register' ? (
                    <RegisterForm bundle={bundle} onRegister={async input => { const r = await registerPublic(token!, input); void refetch(); return r; }} />
                ) : tab === 'entries' ? (
                    <>
                        {chips}
                        <EntryList pairs={event ? bundle.pairs.filter(p => p.event_id === event.id) : []} />
                    </>
                ) : tab === 'schedule' ? (
                    <>
                        <UpNextCard bundle={bundle} />
                        <ScheduleList bundle={bundle} />
                    </>
                ) : tab === 'info' ? (
                    <TournamentInfoView tournament={t} showPoster={false} />
                ) : (
                    <>
                        {chips}
                        {event && <EventResults bundle={bundle} event={event} />}
                    </>
                )}
                <LanguageSelect className="flex justify-center pt-4 text-gray-600 print:hidden" />
            </main>
        </div>
    );
}
