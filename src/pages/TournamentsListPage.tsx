import { tr } from '@/lib/i18n';
import { Link } from 'react-router-dom';
import { CalendarDays, Globe, MapPin, Plus, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTournaments } from '@/hooks/useTournaments';
import { formatEventDates, STATUS_LABEL } from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';
import { useTeamRole } from '@/hooks/useTeamRole';

export default function TournamentsListPage() {
    const { canEdit } = useTeamRole();
    const { data: tournaments, isLoading, error } = useTournaments();

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-12">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                        <Trophy className="h-7 w-7 text-[#a3cf08]" /> {tr('Tournaments')}
                    </h2>
                    <p className="text-sm text-muted-foreground">{tr('Registration, draws, schedule, scores and results in one place.')}</p>
                </div>
                {canEdit && <Link to="/dashboard/tournaments/new" className="w-full sm:w-auto">
                    <Button className="w-full sm:w-auto"><Plus className="h-4 w-4 mr-2" /> {tr('New tournament')}</Button>
                </Link>}
            </div>

            {isLoading && <p className="text-muted-foreground">{tr('Loading…')}</p>}
            {error && (
                <div className="rounded-md border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-900">
                    {tr('Could not load tournaments. Check that the database schema')}
                    <code className="mx-1 rounded bg-white px-1">{tr('server/db/schema.sql')}</code>
                    {tr('is applied.')} <span className="text-xs">({(error as any)?.message})</span>
                </div>
            )}

            {tournaments && tournaments.length === 0 && (
                <Card>
                    <CardContent className="py-12 text-center space-y-3">
                        <p className="text-muted-foreground">{tr('No tournaments yet.')}</p>
                        {canEdit && <Link to="/dashboard/tournaments/new"><Button variant="outline">{tr('Create the first one')}</Button></Link>}
                    </CardContent>
                </Card>
            )}

            <div className="space-y-3">
                {tournaments?.map(t => (
                    <Link key={t.id} to={`/dashboard/tournaments/${t.id}`} className="block">
                        <Card className={cn('hover:border-[#132d24] transition-colors active:bg-gray-50', t.status === 'in_progress' && 'border-green-300')}>
                            <CardContent className="p-4 space-y-3">
                                <div className="flex items-start gap-3">
                                    <div className="flex-1 min-w-0">
                                        <p className="font-semibold leading-snug">{t.name}</p>
                                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                                            <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDates(t)}</span>
                                            {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                                            {t.event_count > 1 && <span>{tr('{event_count} events', { event_count: t.event_count })}</span>}
                                            <span>{t.pair_count} {t.event_count > 1 ? tr('entries') : t.format === 'doubles' ? tr('pairs') : tr('players')}</span>
                                            {canEdit && t.pending_count > 0 && <span className="font-medium text-yellow-800">{tr('{pending_count} to approve', { pending_count: t.pending_count })}</span>}
                                            {t.public_token && <span className="inline-flex items-center gap-1"><Globe className="h-4 w-4" />{tr('public')}</span>}
                                        </div>
                                    </div>
                                    <span className={cn(
                                        'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium',
                                        t.status === 'completed' ? 'bg-gray-100 text-gray-700' : t.status === 'in_progress' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                                    )}>
                                        {STATUS_LABEL[t.status]}
                                    </span>
                                </div>
                                {t.match_count > 0 && (
                                    <div className="flex items-center gap-3">
                                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-200">
                                            <div className="h-full rounded-full bg-[#a3cf08]" style={{ width: `${(t.completed_count / t.match_count) * 100}%` }} />
                                        </div>
                                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{tr('{completed_count}/{match_count} played', { completed_count: t.completed_count, match_count: t.match_count })}</span>
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    </Link>
                ))}
            </div>
        </div>
    );
}
