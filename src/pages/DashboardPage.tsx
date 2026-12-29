import { tr } from '@/lib/i18n';
import { useDashboardStats } from '@/hooks/useDashboardStats';
import { OverallStatsCards } from '@/components/dashboard/OverallStatsCards';
import { MatchTypeDistribution } from '@/components/dashboard/MatchTypeDistribution';
import { SurfaceAnalysis } from '@/components/dashboard/SurfaceAnalysis';
import { TopPlayersCard } from '@/components/dashboard/TopPlayersCard';
import { ActivityFeed } from '@/components/dashboard/ActivityFeed';
import { OpenConfirmationsCard } from '@/components/dashboard/OpenConfirmationsCard';
import { NextSessionCard } from '@/components/sessions/NextSessionCard';
import { FundDueCard } from '@/components/fund/FundDueCard';
import { EloLeaderboardCard } from '@/components/dashboard/EloLeaderboardCard';
import { Link } from 'react-router-dom';
import { ChevronRight, LayoutDashboard, Swords } from 'lucide-react';
import { useTournaments } from '@/hooks/useTournaments';

export default function DashboardPage() {
    const { data: stats, isLoading, error } = useDashboardStats();
    const { data: tournaments } = useTournaments();
    const liveTournament = tournaments?.find(t => t.status === 'in_progress');

    if (isLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <div className="text-center">
                    <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-primary border-r-transparent mb-4"></div>
                    <p className="text-muted-foreground">{tr('Loading dashboard...')}</p>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <div className="text-center">
                    <p className="text-red-600 font-medium mb-2">{tr('Error loading dashboard')}</p>
                    <p className="text-sm text-muted-foreground">{tr('Please try refreshing the page')}</p>
                </div>
            </div>
        );
    }

    if (!stats) {
        return null;
    }

    return (
        <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-500">
            {/* Hero Section */}
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#132d24] via-[#1a4030] to-[#a3cf08] p-5 sm:p-8 text-white shadow-xl">
                <div className="absolute inset-0 bg-grid-white/10 [mask-image:linear-gradient(0deg,transparent,rgba(255,255,255,0.5))]" />
                <div className="relative z-10">
                    <div className="flex items-center gap-3 mb-3">
                        <div className="p-2 sm:p-3 bg-white/20 backdrop-blur-sm rounded-xl">
                            <LayoutDashboard className="h-6 w-6 sm:h-8 sm:w-8" />
                        </div>
                        <div>
                            <h1 className="text-2xl sm:text-4xl font-bold tracking-tight">{tr('Dashboard')}</h1>
                            <p className="text-[#a3cf08] mt-1 font-medium">
                                {tr('Tennis Performance Analytics')}
                            </p>
                        </div>
                    </div>
                    <p className="hidden sm:block text-white/90 max-w-2xl">
                        {tr('Track your progress, analyze your performance, and discover insights to improve your game.')}
                    </p>
                </div>
            </div>

            {/* A tournament being played right now goes first */}
            {liveTournament && (
                <Link
                    to={`/dashboard/tournaments/${liveTournament.id}`}
                    className="flex items-center gap-3 rounded-xl border-2 border-[#a3cf08] bg-white p-4 shadow-sm active:bg-gray-50"
                >
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#132d24] text-[#a3cf08]">
                        <Swords className="h-5 w-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-green-700">{tr('Tournament in progress')}</p>
                        <p className="font-semibold leading-snug">{liveTournament.name}</p>
                        <p className="text-xs text-muted-foreground">
                            {tr('{completed_count}/{match_count} matches played · tap to enter scores', { completed_count: liveTournament.completed_count, match_count: liveTournament.match_count })}
                        </p>
                    </div>
                    <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" />
                </Link>
            )}

            <NextSessionCard />

            <FundDueCard />

            <OpenConfirmationsCard />

            {/* Overall Stats Cards */}
            <OverallStatsCards
                totalPlayers={stats.totalPlayers}
                totalMatches={stats.totalMatches}
                matchesThisMonth={stats.matchesThisMonth}
                activePlayersThisMonth={stats.activePlayersThisMonth}
            />

            {/* Elo Leaderboard */}
            <EloLeaderboardCard />

            {/* Charts Row */}
            <div className="grid gap-6 md:grid-cols-2">
                <MatchTypeDistribution
                    singles={stats.matchesByType.singles}
                    doubles={stats.matchesByType.doubles}
                />
                <SurfaceAnalysis matchesBySurface={stats.matchesBySurface} />
            </div>

            {/* Bottom Row: Top Players + Activity Feed */}
            <div className="grid gap-6 lg:grid-cols-2">
                <TopPlayersCard topPlayers={stats.topPlayers} />
                <ActivityFeed recentMatches={stats.recentMatches} />
            </div>

            {/* Footer Info */}
            <div className="text-center text-sm text-muted-foreground pb-8">
                <p>{tr('Data updates in real-time as you add matches and players')}</p>
            </div>
        </div>
    );
}
