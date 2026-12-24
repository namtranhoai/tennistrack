import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { usePlayerStats, DateRange } from '@/hooks/usePlayerStats';
import { WinLossCard } from './WinLossCard';
import { PerformanceTrendsChart } from './PerformanceTrendsChart';
import { SurfacePerformanceCard } from './SurfacePerformanceCard';
import { TechnicalStatsCard } from './TechnicalStatsCard';
import { RecentMatchesTimeline } from './RecentMatchesTimeline';
import { Button } from '@/components/ui/button';

interface PlayerDashboardProps {
    playerId: number;
    /** Only the detailed stats: the profile page already shows the record and match list. */
    detailOnly?: boolean;
}

export function PlayerDashboard({ playerId, detailOnly = false }: PlayerDashboardProps) {
    const [dateRange, setDateRange] = useState<DateRange>('6months');
    const { data: stats, isLoading, error } = usePlayerStats(playerId, dateRange);

    const dateRangeOptions: { value: DateRange; label: string }[] = [
        { value: '1month', label: tr('1 Month') },
        { value: '3months', label: tr('3 Months') },
        { value: '6months', label: tr('6 Months') },
        { value: '1year', label: tr('1 Year') },
        { value: 'all', label: tr('All Time') },
    ];

    if (isLoading) {
        return (
            <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-8">
                <p className="text-center text-muted-foreground">{tr('Loading dashboard...')}</p>
            </div>
        );
    }

    if (error) {
        return (
            <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-8">
                <p className="text-center text-red-600">{tr('Error loading dashboard')}</p>
            </div>
        );
    }

    if (!stats) {
        return null;
    }

    return (
        <div className="space-y-6">
            {/* Header with Date Range Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h3 className="text-2xl font-bold tracking-tight">{detailOnly ? tr('Detailed stats') : tr('Performance Dashboard')}</h3>
                    <p className="text-sm text-muted-foreground mt-1">
                        {detailOnly ? tr('Trends, surfaces and shot stats from tracked matches') : tr('Overview of player statistics and trends')}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {dateRangeOptions.map((option) => (
                        <Button
                            key={option.value}
                            variant={dateRange === option.value ? 'default' : 'outline'}
                            size="sm"
                            onClick={() => setDateRange(option.value)}
                        >
                            {option.label}
                        </Button>
                    ))}
                </div>
            </div>

            {/* Empty State */}
            {stats.totalMatches === 0 ? (
                <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-12">
                    <div className="text-center">
                        <p className="text-lg font-medium mb-2">{tr('No matches found')}</p>
                        <p className="text-sm text-muted-foreground">
                            {tr('No matches recorded for the selected time period. Try selecting a different date range.')}
                        </p>
                    </div>
                </div>
            ) : (
                <>
                    {/* First Row: Win/Loss and Performance Trends */}
                    <div className="grid gap-6 md:grid-cols-2">
                        {!detailOnly && <WinLossCard
                            wins={stats.wins}
                            losses={stats.losses}
                            totalMatches={stats.totalMatches}
                            winRate={stats.winRate}
                            singleStats={stats.matchesByType.singles}
                            doublesStats={stats.matchesByType.doubles}
                        />}
                        <PerformanceTrendsChart monthlyTrends={stats.monthlyTrends} />
                        {detailOnly && <SurfacePerformanceCard matchesBySurface={stats.matchesBySurface} />}
                    </div>

                    {/* Second Row: Surface Performance and Technical Stats */}
                    <div className="grid gap-6 md:grid-cols-2">
                        {!detailOnly && <SurfacePerformanceCard matchesBySurface={stats.matchesBySurface} />}
                        <TechnicalStatsCard technicalStats={stats.technicalStats} />
                    </div>

                    {/* Third Row: Recent Matches Timeline */}
                    {!detailOnly && <RecentMatchesTimeline recentMatches={stats.recentMatches} />}
                </>
            )}
        </div>
    );
}
