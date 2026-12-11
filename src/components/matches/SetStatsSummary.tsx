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
                <StatCard title="Serve Performance">
                    <StatRow label="Aces" value={techStats?.aces || 0} />
                    <StatRow label="Double Faults" value={techStats?.double_faults || 0} />
                    <StatRow label="1st Serve %" value={<>{techStats?.first_serve_total ? Math.round((techStats.first_serve_in || 0) / techStats.first_serve_total * 100) : 0}%</>} />
                    <StatRow label="1st Serve Points Won" value={techStats?.first_serve_points_won || 0} />
                </StatCard>

                {/* Groundstrokes */}
                <StatCard title="Groundstrokes">
                    <StatRow label="FH Winners" value={techStats?.fh_winners || 0} />
                    <StatRow label="FH Unforced Errors" value={techStats?.fh_unforced_errors || 0} />
                    <div className="border-t my-2"></div>
                    <StatRow label="BH Winners" value={techStats?.bh_winners || 0} />
                    <StatRow label="BH Unforced Errors" value={techStats?.bh_unforced_errors || 0} />
                </StatCard>

                {/* Net & Return */}
                <StatCard title="Net & Return">
                    <StatRow label="Net Points Won" value={techStats?.net_points_won || 0} />
                    <StatRow label="Volley Winners" value={techStats?.volley_winners || 0} />
                    <div className="border-t my-2"></div>
                    <StatRow label="Return Winners" value={techStats?.return_winners || 0} />
                    <StatRow label="Break Points Won" value={techStats?.break_points_won || 0} />
                </StatCard>

                {/* Tactical Stats */}
                <StatCard title="Tactical Performance">
                    <StatRow label="Deuce Games Won" value={<>{tacticalStats?.game_deuce_won || 0}/{tacticalStats?.game_deuce_played || 0}</>} />
                    <StatRow label="BP Saved" value={<>{tacticalStats?.bp_saved || 0}/{tacticalStats?.bp_faced || 0}</>} />
                    <StatRow label="Deep Shots" value={tacticalStats?.deep_shots || 0} />
                    <StatRow label="Short Balls Given" value={tacticalStats?.short_balls_given || 0} />
                </StatCard>

                {/* Physical/Mental Stats */}
                <StatCard title="Physical Performance">
                    <StatRow label="Speed Rating" value={<>{pmStats?.speed_rating || 0}/10</>} />
                    <StatRow label="Recovery Rating" value={<>{pmStats?.recovery_rating || 0}/10</>} />
                    <StatRow label="Fatigue Errors" value={pmStats?.fatigue_errors || 0} />
                </StatCard>

                {/* Mental Stats */}
                <StatCard title="Mental Performance">
                    <StatRow label="Confidence" value={<>{pmStats?.confidence_rating || 0}/10</>} />
                    <StatRow label="Emotion Control" value={<>{pmStats?.emotion_control || 0}/10</>} />
                    <StatRow label="Focus" value={<>{pmStats?.focus_rating || 0}/10</>} />
                    <StatRow label="Tactical Adjustment" value={<>{pmStats?.tactical_adjustment || 0}/10</>} />
                </StatCard>
            </div>

            {pmStats?.coach_notes && (
                <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6">
                    <h4 className="font-semibold mb-3 text-indigo-600">Coach Notes</h4>
                    <p className="text-sm text-muted-foreground">{pmStats.coach_notes}</p>
                </div>
            )}
        </>
    );
}
