import { Link } from 'react-router-dom';
import { CalendarDays, Globe, MapPin, Plus, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTournaments } from '@/hooks/useTournaments';
import { STATUS_LABEL } from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';

export default function TournamentsListPage() {
    const { data: tournaments, isLoading, error } = useTournaments();

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-12">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                        <Trophy className="h-7 w-7 text-[#a3cf08]" /> Tournaments
                    </h2>
                    <p className="text-sm text-muted-foreground">Round robins with fixed pairs, schedule, scores and standings.</p>
                </div>
                <Link to="/dashboard/tournaments/new">
                    <Button><Plus className="h-4 w-4 mr-2" /> New tournament</Button>
                </Link>
            </div>

            {isLoading && <p className="text-muted-foreground">Loading…</p>}
            {error && (
                <div className="rounded-md border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-900">
                    Could not load tournaments. If this is the first time, run
                    <code className="mx-1 rounded bg-white px-1">supabase/migrations/20261210000000_tournaments.sql</code>
                    in the Supabase SQL editor. <span className="text-xs">({(error as any)?.message})</span>
                </div>
            )}

            {tournaments && tournaments.length === 0 && (
                <Card>
                    <CardContent className="py-12 text-center space-y-3">
                        <p className="text-muted-foreground">No tournaments yet.</p>
                        <Link to="/dashboard/tournaments/new"><Button variant="outline">Create the first one</Button></Link>
                    </CardContent>
                </Card>
            )}

            <div className="space-y-3">
                {tournaments?.map(t => (
                    <Link key={t.id} to={`/dashboard/tournaments/${t.id}`} className="block">
                        <Card className="hover:border-[#132d24] transition-colors">
                            <CardContent className="py-4 flex flex-wrap items-center gap-4">
                                <div className="flex-1 min-w-0">
                                    <p className="font-semibold truncate">{t.name}</p>
                                    <div className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{t.event_date}</span>
                                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                                        <span>{t.pair_count} {t.format === 'doubles' ? 'pairs' : 'players'}</span>
                                        {t.public_token && <span className="inline-flex items-center gap-1"><Globe className="h-4 w-4" />public</span>}
                                    </div>
                                </div>
                                <div className="text-right">
                                    <span className={cn(
                                        'rounded-full px-3 py-1 text-xs font-medium',
                                        t.status === 'completed' ? 'bg-gray-100 text-gray-700' : t.status === 'in_progress' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                                    )}>
                                        {STATUS_LABEL[t.status]}
                                    </span>
                                    <p className="mt-1 text-xs text-muted-foreground">{t.completed_count}/{t.match_count} matches played</p>
                                </div>
                            </CardContent>
                        </Card>
                    </Link>
                ))}
            </div>
        </div>
    );
}
