import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { CalendarDays, MapPin, RefreshCw, Trophy } from 'lucide-react';
import { usePublicTournament } from '@/hooks/useTournaments';
import { describeScoring, normalizeScoring } from '@/lib/tournament';
import { ScheduleList, StandingsTable, useStandings } from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';

/** Read-only page for anyone with the share link (no login). */
export default function PublicTournamentPage() {
    const { token } = useParams<{ token: string }>();
    const { data: bundle, isLoading, error, dataUpdatedAt, refetch, isFetching } = usePublicTournament(token);
    const standings = useStandings(bundle);
    const [tab, setTab] = useState<'schedule' | 'standings'>('schedule');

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

    return (
        <div className="min-h-screen bg-gray-50">
            <header className="bg-[#132d24] text-white">
                <div className="max-w-3xl mx-auto px-4 py-6 space-y-2">
                    <h1 className="text-2xl font-bold flex items-center gap-2">
                        <Trophy className="h-6 w-6 text-[#a3cf08]" /> {t.name}
                    </h1>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{t.event_date}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                        <span>{describeScoring(normalizeScoring(t.scoring))}</span>
                    </div>
                    {t.notes && <p className="text-sm text-white/90">{t.notes}</p>}
                    <p className="text-xs text-white/60">{done}/{bundle.matches.length} matches played</p>
                </div>
            </header>

            <main className="max-w-3xl mx-auto px-4 py-4 space-y-4">
                <div className="flex items-center gap-1 border-b">
                    {(['schedule', 'standings'] as const).map(key => (
                        <button
                            key={key}
                            onClick={() => setTab(key)}
                            className={cn(
                                '-mb-px border-b-2 px-4 py-2 text-sm font-medium capitalize',
                                tab === key ? 'border-[#132d24] text-[#132d24]' : 'border-transparent text-muted-foreground'
                            )}
                        >
                            {key}
                        </button>
                    ))}
                    <button
                        onClick={() => refetch()}
                        className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground"
                        title="Updates every 30 seconds"
                    >
                        <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
                        {new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </button>
                </div>
                {tab === 'schedule' ? <ScheduleList bundle={bundle} /> : <StandingsTable bundle={bundle} standings={standings} />}
            </main>
        </div>
    );
}
