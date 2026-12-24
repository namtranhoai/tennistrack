import { tr } from '@/lib/i18n';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { PlayerComparisonStats } from '@/hooks/usePlayerComparison';
import { Trophy, Target, TrendingUp, Zap } from 'lucide-react';

interface ComparisonStatsGridProps {
    player1Stats: PlayerComparisonStats | null;
    player2Stats: PlayerComparisonStats | null;
    player1Name: string;
    player2Name: string;
}

function StatRow({
    label,
    value1,
    value2,
    format = 'number',
    higherIsBetter = true,
}: {
    label: string;
    /** null = no data for that player */
    value1: number | null;
    value2: number | null;
    format?: 'number' | 'percentage' | 'decimal';
    higherIsBetter?: boolean;
}) {
    const comparable = value1 !== null && value2 !== null;
    const isBetter1 = comparable && (higherIsBetter ? value1 > value2 : value1 < value2);
    const isBetter2 = comparable && (higherIsBetter ? value2 > value1 : value2 < value1);

    const formatValue = (val: number | null) => {
        if (val === null) return '–';
        if (format === 'percentage') return `${val.toFixed(1)}%`;
        if (format === 'decimal') return val.toFixed(1);
        return val.toString();
    };

    return (
        <div className="grid grid-cols-7 gap-4 py-3 border-b last:border-0">
            <div
                className={`col-span-2 text-right font-medium ${isBetter1 ? 'text-green-600' : ''
                    }`}
            >
                {formatValue(value1)}
            </div>
            <div className="col-span-3 text-center text-sm text-muted-foreground">
                {label}
            </div>
            <div
                className={`col-span-2 text-left font-medium ${isBetter2 ? 'text-green-600' : ''
                    }`}
            >
                {formatValue(value2)}
            </div>
        </div>
    );
}

export function ComparisonStatsGrid({
    player1Stats,
    player2Stats,
    player1Name,
    player2Name,
}: ComparisonStatsGridProps) {
    if (!player1Stats || !player2Stats) {
        return (
            <Card>
                <CardContent className="p-8 text-center text-muted-foreground">
                    {tr('Select both players to see comparison')}
                </CardContent>
            </Card>
        );
    }

    const surfaces = Array.from(
        new Set([
            ...Object.keys(player1Stats.bySurface),
            ...Object.keys(player2Stats.bySurface),
        ])
    );

    // Most matches have no shot stats, and "0 aces" would be wrong for them
    const tech1 = player1Stats.technicalStats.matchesWithStats > 0 ? player1Stats.technicalStats : null;
    const tech2 = player2Stats.technicalStats.matchesWithStats > 0 ? player2Stats.technicalStats : null;

    return (
        <div className="space-y-6">
            {/* Overall Record */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Trophy className="h-5 w-5 text-yellow-500" />
                        {tr('Overall Record')}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {/* Player Names Header */}
                    <div className="grid grid-cols-7 gap-4 pb-3 border-b-2 mb-3">
                        <div className="col-span-2 text-right font-bold text-blue-600">
                            {player1Name}
                        </div>
                        <div className="col-span-3 text-center font-bold"></div>
                        <div className="col-span-2 text-left font-bold text-purple-600">
                            {player2Name}
                        </div>
                    </div>

                    <StatRow
                        label={tr('Total Matches')}
                        value1={player1Stats.totalMatches}
                        value2={player2Stats.totalMatches}
                    />
                    <StatRow
                        label={tr('Wins')}
                        value1={player1Stats.wins}
                        value2={player2Stats.wins}
                    />
                    <StatRow
                        label={tr('Losses')}
                        value1={player1Stats.losses}
                        value2={player2Stats.losses}
                        higherIsBetter={false}
                    />
                    <StatRow
                        label={tr('Win Rate')}
                        value1={player1Stats.winRate}
                        value2={player2Stats.winRate}
                        format="percentage"
                    />
                </CardContent>
            </Card>

            {/* Surface Performance */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Target className="h-5 w-5 text-orange-500" />
                        {tr('Surface Performance')}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {surfaces.map((surface) => {
                        const p1Surface = player1Stats.bySurface[surface] || {
                            winRate: 0,
                            wins: 0,
                            total: 0,
                        };
                        const p2Surface = player2Stats.bySurface[surface] || {
                            winRate: 0,
                            wins: 0,
                            total: 0,
                        };

                        return (
                            <div key={surface} className="mb-4 last:mb-0">
                                <h4 className="text-sm font-semibold mb-2 capitalize">
                                    {tr(surface)}
                                </h4>
                                <StatRow
                                    label={tr('Win Rate')}
                                    value1={p1Surface.winRate}
                                    value2={p2Surface.winRate}
                                    format="percentage"
                                />
                                <StatRow
                                    label={tr('Wins / Total')}
                                    value1={p1Surface.wins}
                                    value2={p2Surface.wins}
                                />
                            </div>
                        );
                    })}
                </CardContent>
            </Card>

            {/* Match Type */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <TrendingUp className="h-5 w-5 text-blue-500" />
                        {tr('By Match Type')}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="mb-4">
                        <h4 className="text-sm font-semibold mb-2">{tr('Singles')}</h4>
                        <StatRow
                            label={tr('Win Rate')}
                            value1={player1Stats.byType.singles.winRate}
                            value2={player2Stats.byType.singles.winRate}
                            format="percentage"
                        />
                        <StatRow
                            label={tr('Matches Played')}
                            value1={player1Stats.byType.singles.total}
                            value2={player2Stats.byType.singles.total}
                        />
                    </div>
                    <div>
                        <h4 className="text-sm font-semibold mb-2">{tr('Doubles')}</h4>
                        <StatRow
                            label={tr('Win Rate')}
                            value1={player1Stats.byType.doubles.winRate}
                            value2={player2Stats.byType.doubles.winRate}
                            format="percentage"
                        />
                        <StatRow
                            label={tr('Matches Played')}
                            value1={player1Stats.byType.doubles.total}
                            value2={player2Stats.byType.doubles.total}
                        />
                    </div>
                </CardContent>
            </Card>

            {/* Technical Stats */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Zap className="h-5 w-5 text-green-500" />
                        {tr('Technical Averages')}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {!tech1 && !tech2 && (
                        <p className="pb-3 text-center text-sm text-muted-foreground">
                            {tr('No shot stats recorded for either player yet')}
                        </p>
                    )}
                    <StatRow
                        label={tr('1st Serve %')}
                        value1={tech1?.avgFirstServePercentage ?? null}
                        value2={tech2?.avgFirstServePercentage ?? null}
                        format="percentage"
                    />
                    <StatRow
                        label={tr('Aces / Match')}
                        value1={tech1?.avgAcesPerMatch ?? null}
                        value2={tech2?.avgAcesPerMatch ?? null}
                        format="decimal"
                    />
                    <StatRow
                        label={tr('Double Faults / Match')}
                        value1={tech1?.avgDoubleFaultsPerMatch ?? null}
                        value2={tech2?.avgDoubleFaultsPerMatch ?? null}
                        format="decimal"
                        higherIsBetter={false}
                    />
                    <StatRow
                        label={tr('Winners / Match')}
                        value1={tech1?.avgWinnersPerMatch ?? null}
                        value2={tech2?.avgWinnersPerMatch ?? null}
                        format="decimal"
                    />
                    <StatRow
                        label={tr('Unforced Errors / Match')}
                        value1={tech1?.avgUnforcedErrorsPerMatch ?? null}
                        value2={tech2?.avgUnforcedErrorsPerMatch ?? null}
                        format="decimal"
                        higherIsBetter={false}
                    />
                    <StatRow
                        label={tr('Net Success %')}
                        value1={tech1?.avgNetSuccessRate ?? null}
                        value2={tech2?.avgNetSuccessRate ?? null}
                        format="percentage"
                    />
                </CardContent>
            </Card>
        </div>
    );
}
