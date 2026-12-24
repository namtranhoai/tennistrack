import { tr } from '@/lib/i18n';
import type { ReactNode } from 'react';
import type { SetPhysicalMentalStatsRow, SetTacticalStatsRow, SetTechStatsRow } from '@/types/extended';

function StatCard({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6">
            <h4 className="font-semibold mb-4 text-indigo-600">{title}</h4>
            <div className="space-y-3 text-sm">
                {children}
            </div>
        </div>
    );
}

function StatRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="flex justify-between">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-medium">{value}</span>
        </div>
    );
}

interface SetStatsSummaryProps {
    techStats?: SetTechStatsRow;
    tacticalStats?: SetTacticalStatsRow;
    pmStats?: SetPhysicalMentalStatsRow;
}

/** Read-only summary of one player's stats in one set (match detail page). */
export default function SetStatsSummary({ techStats, tacticalStats, pmStats }: SetStatsSummaryProps) {
    return (
        <>
            {/* Stats Display */}
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {/* Serve Stats */}
                <StatCard title={tr('Serve Performance')}>
                    <StatRow label={tr('Aces')} value={techStats?.aces || 0} />
                    <StatRow label={tr('Double Faults')} value={techStats?.double_faults || 0} />
                    <StatRow label={tr('1st Serve %')} value={<>{techStats?.first_serve_total ? Math.round((techStats.first_serve_in || 0) / techStats.first_serve_total * 100) : 0}%</>} />
                    <StatRow label={tr('1st Serve Points Won')} value={techStats?.first_serve_points_won || 0} />
                </StatCard>

                {/* Groundstrokes */}
                <StatCard title={tr('Groundstrokes')}>
                    <StatRow label={tr('FH Winners')} value={techStats?.fh_winners || 0} />
                    <StatRow label={tr('FH Unforced Errors')} value={techStats?.fh_unforced_errors || 0} />
                    <div className="border-t my-2"></div>
                    <StatRow label={tr('BH Winners')} value={techStats?.bh_winners || 0} />
                    <StatRow label={tr('BH Unforced Errors')} value={techStats?.bh_unforced_errors || 0} />
                </StatCard>

                {/* Net & Return */}
                <StatCard title={tr('Net & Return')}>
                    <StatRow label={tr('Net Points Won')} value={techStats?.net_points_won || 0} />
                    <StatRow label={tr('Volley Winners')} value={techStats?.volley_winners || 0} />
                    <div className="border-t my-2"></div>
                    <StatRow label={tr('Return Winners')} value={techStats?.return_winners || 0} />
                    <StatRow label={tr('Break Points Won')} value={techStats?.break_points_won || 0} />
                </StatCard>

                {/* Tactical Stats */}
                <StatCard title={tr('Tactical Performance')}>
                    <StatRow label={tr('Deuce Games Won')} value={<>{tacticalStats?.game_deuce_won || 0}/{tacticalStats?.game_deuce_played || 0}</>} />
                    <StatRow label={tr('BP Saved')} value={<>{tacticalStats?.bp_saved || 0}/{tacticalStats?.bp_faced || 0}</>} />
                    <StatRow label={tr('Deep Shots')} value={tacticalStats?.deep_shots || 0} />
                    <StatRow label={tr('Short Balls Given')} value={tacticalStats?.short_balls_given || 0} />
                </StatCard>

                {/* Physical/Mental Stats */}
                <StatCard title={tr('Physical Performance')}>
                    <StatRow label={tr('Speed Rating')} value={<>{pmStats?.speed_rating || 0}/10</>} />
                    <StatRow label={tr('Recovery Rating')} value={<>{pmStats?.recovery_rating || 0}/10</>} />
                    <StatRow label={tr('Fatigue Errors')} value={pmStats?.fatigue_errors || 0} />
                </StatCard>

                {/* Mental Stats */}
                <StatCard title={tr('Mental Performance')}>
                    <StatRow label={tr('Confidence')} value={<>{pmStats?.confidence_rating || 0}/10</>} />
                    <StatRow label={tr('Emotion Control')} value={<>{pmStats?.emotion_control || 0}/10</>} />
                    <StatRow label={tr('Focus')} value={<>{pmStats?.focus_rating || 0}/10</>} />
                    <StatRow label={tr('Tactical Adjustment')} value={<>{pmStats?.tactical_adjustment || 0}/10</>} />
                </StatCard>
            </div>

            {pmStats?.coach_notes && (
                <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6">
                    <h4 className="font-semibold mb-3 text-indigo-600">{tr('Coach Notes')}</h4>
                    <p className="text-sm text-muted-foreground">{pmStats.coach_notes}</p>
                </div>
            )}
        </>
    );
}
