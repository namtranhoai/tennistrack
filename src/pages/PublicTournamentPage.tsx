import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CalendarDays, MapPin, RefreshCw, Trophy } from 'lucide-react';
import { usePublicTournament } from '@/hooks/useTournaments';
import { describeScoring, normalizeScoring } from '@/lib/tournament';
import { formatEventDate, ScheduleList, StandingsTable, UpNextCard, useStandings } from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';
import { hasInfo, PosterImage, TournamentInfoView } from '@/components/tournaments/TournamentInfo';

type PublicTab = 'schedule' | 'standings' | 'info';

/** Read-only page for anyone with the share link (no login). */
export default function PublicTournamentPage() {
    const { token } = useParams<{ token: string }>();
    const { data: bundle, isLoading, error, dataUpdatedAt, refetch, isFetching } = usePublicTournament(token);
    const standings = useStandings(bundle);
    const [chosenTab, setTab] = useState<PublicTab | null>(null);
    const name = bundle?.tournament.name;

    // Browser tab title (link previews get theirs from the server, see deploy/nginx.conf)
    useEffect(() => {
        if (!name) return;
        const before = document.title;
        document.title = `${name} · TennisTrack`;
        return () => { document.title = before; };
    }, [name]);

    if (isLoading) return <div className="min-h-screen grid place-items-center text-muted-foreground">Loading…</div>;
    if (error || !bundle) {
        return (
            <div className="min-h-screen grid place-items-center p-6 text-center">
                <div className="space-y-2">
                    <p className="text-lg font-semibold">This link does not work</p>
                    <p className="text-sm text-muted-foreground">The organiser may have turned it off. Ask them for a new link.</p>
                </div>
            </div>
        );
    }

    const t = bundle.tournament;
    const done = bundle.matches.filter(m => m.status === 'completed').length;

    // Once every match is played, open on the final standings
    const withInfo = hasInfo({ ...t, poster_url: null }); // the poster is already in the header
    const tabs: PublicTab[] = withInfo ? ['schedule', 'standings', 'info'] : ['schedule', 'standings'];
    const tab: PublicTab = chosenTab ?? (bundle.matches.length > 0 && done === bundle.matches.length ? 'standings' : 'schedule');
    const pct = bundle.matches.length ? (done / bundle.matches.length) * 100 : 0;

    return (
        <div className="min-h-screen bg-gray-50">
            <header className="bg-[#132d24] text-white pt-[env(safe-area-inset-top)]">
                <div className="max-w-3xl mx-auto px-4 py-5 space-y-2">
                    {t.poster_url && <PosterImage url={t.poster_url} alt={`Poster: ${t.name}`} className="mb-3 rounded-lg bg-black/20 [&_img]:max-h-[45vh]" />}
                    <h1 className="text-2xl font-bold leading-tight">
                        <Trophy className="inline h-6 w-6 mr-2 -mt-1 text-[#a3cf08]" />{t.name}
                    </h1>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDate(t.event_date)}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                        <span>{describeScoring(normalizeScoring(t.scoring))}</span>
                    </div>
                    {t.notes && <p className="rounded-md bg-white/10 px-3 py-2 text-sm text-white/90">{t.notes}</p>}
                    <div className="pt-1">
                        <div className="flex justify-between text-xs text-white/70">
                            <span>{done} of {bundle.matches.length} matches played</span>
                            <button onClick={() => refetch()} className="inline-flex items-center gap-1" title="Updates every 30 seconds">
                                <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
                                {new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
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
                    <div className={cn('grid gap-1 rounded-lg bg-gray-200/70 p-1', tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
                        {tabs.map(key => (
                            <button
                                key={key}
                                onClick={() => setTab(key)}
                                className={cn(
                                    'rounded-md py-2 text-sm font-medium capitalize transition-colors',
                                    tab === key ? 'bg-white text-[#132d24] shadow-sm' : 'text-gray-600'
                                )}
                            >
                                {key}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <main className="max-w-3xl mx-auto px-4 pb-10 pt-2 space-y-4">
                {tab === 'schedule' ? (
                    <>
                        <UpNextCard bundle={bundle} />
                        <ScheduleList bundle={bundle} />
                    </>
                ) : tab === 'info' ? (
                    <TournamentInfoView tournament={t} showPoster={false} />
                ) : (
                    <StandingsTable bundle={bundle} standings={standings} />
                )}
            </main>
        </div>
    );
}
