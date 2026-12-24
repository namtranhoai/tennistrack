import { tr } from '@/lib/i18n';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Medal, ChevronRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import { useTeamStandings } from '@/hooks/useRatings';
import { PlayerAvatar } from '@/components/players/PlayerAvatar';
import { TierBadge, RatingDelta, formatRating } from '@/components/rankings/RatingBits';
import { useTeamRole } from '@/hooks/useTeamRole';

const rankStyle = ['bg-yellow-400', 'bg-slate-300', 'bg-orange-300'];

export function EloLeaderboardCard({ limit = 5 }: { limit?: number }) {
    const { canEdit } = useTeamRole();
    const { data: players } = usePlayers();
    const { standings, isLoading, error } = useTeamStandings();

    const rows = useMemo(() => {
        return [...standings.values()]
            .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
            .map(s => ({ s, p: players?.find(pl => pl.player_id === s.player_id) }))
            .filter(r => r.p)
            .slice(0, limit);
    }, [standings, players, limit]);

    const movers = useMemo(() => {
        return [...standings.values()]
            .filter(s => Math.abs(s.change7d) >= 0.5)
            .sort((a, b) => b.change7d - a.change7d)
            .map(s => ({ s, p: players?.find(pl => pl.player_id === s.player_id) }))
            .filter(r => r.p)
            .slice(0, 3);
    }, [standings, players]);

    return (
        <Card className="transition-all duration-300 hover:shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="flex items-center gap-2">
                    <Medal className="h-5 w-5 text-yellow-500" />
                    {tr('Elo Leaderboard')}
                </CardTitle>
                <Link to="/dashboard/rankings" className="text-sm text-primary flex items-center hover:underline">
                    {tr('Full rankings')} <ChevronRight className="h-4 w-4" />
                </Link>
            </CardHeader>
            <CardContent>
                {isLoading ? (
                    <p className="text-sm text-muted-foreground text-center py-6">{tr('Loading…')}</p>
                ) : error || rows.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">
                        {tr('No rated matches yet.')}{canEdit && <> <Link to="/dashboard/matches/quick" className="text-primary hover:underline">{tr('Record a quick result')}</Link></>}
                    </p>
                ) : (
                    <div className="grid gap-6 lg:grid-cols-3">
                        <div className="space-y-2 lg:col-span-2">
                            {rows.map(({ s, p }, i) => (
                                <Link
                                    key={s.player_id}
                                    to={`/dashboard/players/${s.player_id}`}
                                    className="flex items-center gap-3 p-2 rounded-lg border hover:bg-accent transition-colors"
                                >
                                    <div className={`flex items-center justify-center w-7 h-7 rounded-full text-sm font-bold ${rankStyle[i] || 'bg-gray-100'} ${i < 3 ? 'text-white' : 'text-gray-600'}`}>
                                        {s.rank}
                                    </div>
                                    <PlayerAvatar url={p!.avatar_url} alt={p!.full_name} size="sm" />
                                    <div className="flex-1 min-w-0">
                                        <p className="font-medium truncate">{p!.full_name}</p>
                                        <TierBadge tier={s.tier} />
                                    </div>
                                    <div className="text-right">
                                        <div className="font-bold tabular-nums">{formatRating(s.rating)}</div>
                                        <RatingDelta value={s.change7d} className="text-xs" />
                                    </div>
                                </Link>
                            ))}
                        </div>
                        <div>
                            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-2">{tr('Movers · last 7 days')}</p>
                            {movers.length === 0 ? (
                                <p className="text-sm text-muted-foreground">{tr('No rating changes this week.')}</p>
                            ) : (
                                <div className="space-y-2">
                                    {movers.map(({ s, p }) => (
                                        <div key={s.player_id} className="flex items-center justify-between text-sm">
                                            <span className="truncate">{p!.full_name}</span>
                                            <RatingDelta value={s.change7d} />
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
