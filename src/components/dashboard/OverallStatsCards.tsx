import { tr } from '@/lib/i18n';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Users, Trophy, Calendar, TrendingUp } from 'lucide-react';

interface OverallStatsCardsProps {
    totalPlayers: number;
    totalMatches: number;
    matchesThisMonth: number;
    activePlayersThisMonth: number;
}

export function OverallStatsCards({
    totalPlayers,
    totalMatches,
    matchesThisMonth,
    activePlayersThisMonth,
}: OverallStatsCardsProps) {
    const stats = [
        {
            title: tr('Total Players'),
            value: totalPlayers,
            icon: Users,
            gradient: 'from-blue-500 to-cyan-500',
            iconColor: 'text-blue-600',
            bgColor: 'bg-blue-50',
        },
        {
            title: tr('Total Matches'),
            value: totalMatches,
            icon: Trophy,
            gradient: 'from-purple-500 to-pink-500',
            iconColor: 'text-purple-600',
            bgColor: 'bg-purple-50',
        },
        {
            title: tr('Matches This Month'),
            value: matchesThisMonth,
            icon: Calendar,
            gradient: 'from-green-500 to-emerald-500',
            iconColor: 'text-green-600',
            bgColor: 'bg-green-50',
        },
        {
            title: tr('Active Players This Month'),
            value: activePlayersThisMonth,
            icon: TrendingUp,
            gradient: 'from-orange-500 to-red-500',
            iconColor: 'text-orange-600',
            bgColor: 'bg-orange-50',
        },
    ];

    return (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {stats.map((stat, index) => {
                const Icon = stat.icon;
                return (
                    <Card
                        key={stat.title}
                        className="relative overflow-hidden transition-all duration-300 hover:shadow-lg hover:-translate-y-1 animate-in fade-in slide-in-from-bottom-4"
                        style={{
                            animationDelay: `${index * 100}ms`,
                            animationFillMode: 'backwards',
                        }}
                    >
                        {/* Gradient background overlay */}
                        <div className={`absolute inset-0 bg-gradient-to-br ${stat.gradient} opacity-5`} />

                        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 p-4 pb-2 sm:p-6 sm:pb-2 relative z-10">
                            <CardTitle className="text-xs sm:text-sm font-medium text-muted-foreground leading-snug">
                                {stat.title}
                            </CardTitle>
                            <div className={`${stat.bgColor} p-2 rounded-lg`}>
                                <Icon className={`h-4 w-4 ${stat.iconColor}`} />
                            </div>
                        </CardHeader>
                        <CardContent className="relative z-10 p-4 pt-0 sm:p-6 sm:pt-0">
                            <div className="text-2xl sm:text-3xl font-bold bg-gradient-to-br from-foreground to-foreground/70 bg-clip-text">
                                {stat.value}
                            </div>
                        </CardContent>
                    </Card>
                );
            })}
        </div>
    );
}
