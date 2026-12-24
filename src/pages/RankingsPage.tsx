import { tr } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Medal, RefreshCw, Settings2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePlayers } from '@/hooks/usePlayers';
import { useRecomputeRatings, useTeamStandings } from '@/hooks/useRatings';
import { useAuth } from '@/contexts/AuthContext';
import { PlayerAvatar } from '@/components/players/PlayerAvatar';
import { TierBadge, RatingDelta, formatRating } from '@/components/rankings/RatingBits';
import { EloRulesEditor } from '@/components/rankings/EloRulesEditor';
import type { PlayerStanding, Tier } from '@/lib/elo';
import { cn } from '@/lib/utils';
import { useTeamRole } from '@/hooks/useTeamRole';

interface Row extends PlayerStanding {
    full_name: string;
    avatar_url: string | null;
}

export default function RankingsPage() {
    const { data: players } = usePlayers();
    const { standings, rules, isLoading, error } = useTeamStandings();
    const recompute = useRecomputeRatings();
    const { teamMembership } = useAuth();
    const isAdmin = teamMembership?.role === 'admin';
    const { canEdit } = useTeamRole();
    const [showRules, setShowRules] = useState(false);
    const [tierFilter, setTierFilter] = useState<Tier | 'all'>('all');

    const rows = useMemo<Row[]>(() => {
        const list: Row[] = [];
        for (const s of standings.values()) {
            const p = players?.find(pl => pl.player_id === s.player_id);
            if (!p) continue; // deleted player
            list.push({ ...s, full_name: p.full_name, avatar_url: p.avatar_url });
        }
        return list.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    }, [standings, players]);

    const podium = rows.slice(0, 3);
    const filtered = tierFilter === 'all' ? rows : rows.filter(r => r.tier === tierFilter);
    const tierCounts = useMemo(() => {
        const c = { gold: 0, silver: 0, bronze: 0 };
        rows.forEach(r => r.tier && c[r.tier]++);
        return c;
    }, [rows]);

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                        <Medal className="h-7 w-7 text-yellow-500" /> {tr('Rankings')}
                    </h2>
                    <p className="text-sm text-muted-foreground">{tr('Team Elo ladder. Updated after every completed match.')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {canEdit && <Link to="/dashboard/matches/quick" className="hidden lg:block">
                        <Button><Zap className="h-4 w-4 mr-2" /> {tr('Quick result')}</Button>
                    </Link>}
                    {canEdit && <Button variant="outline" size="sm" className="lg:h-10 lg:px-4" onClick={() => recompute.mutate()} disabled={recompute.isPending}>
                        <RefreshCw className={cn('h-4 w-4 mr-2', recompute.isPending && 'animate-spin')} />
                        {tr('Recalculate')}
                    </Button>}
                    {isAdmin && (
                        <Button variant="outline" size="sm" className="lg:h-10 lg:px-4" onClick={() => setShowRules(s => !s)}>
                            <Settings2 className="h-4 w-4 mr-2" /> {tr('Elo rules')}
                        </Button>
                    )}
                </div>
            </div>

            {(error || recompute.isError) && (
                <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                    {tr('Could not load ratings. Check that the database schema (')}<code>{tr('server/db/schema.sql')}</code>{tr(') is applied, then press Recalculate.')}
                </div>
            )}

            {showRules && isAdmin && rules && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-lg">{tr('Elo rules for this team')}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <EloRulesEditor rules={rules} onDone={() => setShowRules(false)} />
                    </CardContent>
                </Card>
            )}

            {isLoading ? (
                <div className="text-center py-12 text-muted-foreground">{tr('Loading rankings…')}</div>
            ) : rows.length === 0 ? (
                <Card>
                    <CardContent className="py-12 text-center text-muted-foreground space-y-2">
                        <p>{tr('No rated matches yet.')}</p>
                        <p className="text-sm">{tr('Record a completed match (or press Recalculate to rate existing matches).')}</p>
                    </CardContent>
                </Card>
            ) : (
                <>
                    <Podium rows={podium} />

                    <div className="flex flex-wrap gap-2">
                        {(['all', 'gold', 'silver', 'bronze'] as const).map(t => (
                            <button
                                key={t}
                                onClick={() => setTierFilter(t)}
                                className={cn(
                                    'rounded-full border px-3 py-1 text-sm capitalize',
                                    tierFilter === t ? 'bg-[#132d24] text-white border-[#132d24]' : 'bg-white hover:bg-gray-50'
                                )}
                            >
                                {t === 'all' ? tr('All ({n})', { n: rows.length }) : `${tr(t)} (${tierCounts[t]})`}
                            </button>
                        ))}
                    </div>

                    <div className="rounded-md border bg-white overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-12">#</TableHead>
                                    <TableHead>{tr('Player')}</TableHead>
                                    <TableHead className="hidden sm:table-cell">{tr('Tier')}</TableHead>
                                    <TableHead className="text-right">{tr('Elo')}</TableHead>
                                    <TableHead className="hidden sm:table-cell text-right">{tr('±7 days')}</TableHead>
                                    <TableHead className="hidden sm:table-cell text-right">{tr('W-L')}</TableHead>
                                    <TableHead className="hidden md:table-cell text-right">{tr('Win %')}</TableHead>
                                    <TableHead className="hidden md:table-cell text-right">{tr('Last match')}</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filtered.map(r => (
                                    <TableRow key={r.player_id}>
                                        <TableCell className="w-10 pr-0 font-semibold">{r.rank}</TableCell>
                                        <TableCell>
                                            <Link to={`/dashboard/players/${r.player_id}`} className="flex items-center gap-3 hover:underline">
                                                <PlayerAvatar url={r.avatar_url} alt={r.full_name} size="sm" className="shrink-0" />
                                                <span className="min-w-0">
                                                    <span className="block font-medium leading-snug">{r.full_name}</span>
                                                    <span className="flex items-center gap-2 text-xs text-muted-foreground sm:hidden">
                                                        <TierBadge tier={r.tier} className="px-1.5 py-0 text-[10px]" />
                                                        <span className="tabular-nums">{r.wins}W {r.losses}L</span>
                                                    </span>
                                                </span>
                                            </Link>
                                        </TableCell>
                                        <TableCell className="hidden sm:table-cell"><TierBadge tier={r.tier} /></TableCell>
                                        <TableCell className="text-right">
                                            <span className="block text-base font-bold tabular-nums">{formatRating(r.rating)}</span>
                                            <RatingDelta value={r.change7d} className="text-xs sm:hidden" />
                                        </TableCell>
                                        <TableCell className="hidden sm:table-cell text-right"><RatingDelta value={r.change7d} /></TableCell>
                                        <TableCell className="hidden sm:table-cell text-right tabular-nums">{r.wins}-{r.losses}</TableCell>
                                        <TableCell className="hidden md:table-cell text-right tabular-nums">
                                            {r.matches ? Math.round((r.wins / r.matches) * 100) : 0}%
                                        </TableCell>
                                        <TableCell className="hidden md:table-cell text-right text-sm text-muted-foreground">{r.lastMatchDate || '—'}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                </>
            )}
        </div>
    );
}

function Podium({ rows }: { rows: Row[] }) {
    // Display order: 2nd, 1st, 3rd
    const order = [rows[1], rows[0], rows[2]];
    const heights = ['h-24', 'h-32', 'h-16'];
    const colors = ['bg-slate-300', 'bg-yellow-400', 'bg-orange-300'];
    const places = [2, 1, 3];

    return (
        <Card className="overflow-hidden">
            <CardContent className="pt-8">
                <div className="flex items-end justify-center gap-3 sm:gap-6">
                    {order.map((r, i) =>
                        r ? (
                            <Link
                                key={r.player_id}
                                to={`/dashboard/players/${r.player_id}`}
                                className="flex flex-col items-center w-24 sm:w-32 group"
                            >
                                <PlayerAvatar url={r.avatar_url} alt={r.full_name} size={places[i] === 1 ? 'lg' : 'md'} className={cn(places[i] === 1 && 'ring-4 ring-yellow-400')} />
                                <span className="mt-2 text-sm font-semibold text-center line-clamp-2 group-hover:underline">{r.full_name}</span>
                                <span className="text-lg font-bold tabular-nums">{formatRating(r.rating)}</span>
                                <RatingDelta value={r.change7d} className="text-xs" />
                                <div className={cn('mt-2 w-full rounded-t-lg flex items-start justify-center pt-2 text-2xl font-extrabold text-white', heights[i], colors[i])}>
                                    {places[i]}
                                </div>
                            </Link>
                        ) : (
                            <div key={i} className="w-24 sm:w-32" />
                        )
                    )}
                </div>
            </CardContent>
        </Card>
    );
}
