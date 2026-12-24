import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { SetTechStatsRow } from '@/types/extended';
import StatNumberField from './StatNumberField';
import { Button } from '@/components/ui/button';
import { useUpdateSetTechStats } from '@/hooks/useSetStats';

interface TechnicalStatsFormProps {
    setId: number;
    matchPlayerId: number;
    initialData?: SetTechStatsRow;
    onSuccess?: () => void;
    onCancel?: () => void;
}

export default function TechnicalStatsForm({ setId, matchPlayerId, initialData, onSuccess, onCancel }: TechnicalStatsFormProps) {
    const updateMutation = useUpdateSetTechStats();

    const [formData, setFormData] = useState({
        // Serve Stats
        first_serve_in: initialData?.first_serve_in ?? 0,
        first_serve_total: initialData?.first_serve_total ?? 0,
        first_serve_points_won: initialData?.first_serve_points_won ?? 0,
        second_serve_in: initialData?.second_serve_in ?? 0,
        second_serve_total: initialData?.second_serve_total ?? 0,
        second_serve_points_won: initialData?.second_serve_points_won ?? 0,
        aces: initialData?.aces ?? 0,
        double_faults: initialData?.double_faults ?? 0,
        serve_plus1_points_won: initialData?.serve_plus1_points_won ?? 0,
        // Return Stats
        returns_in: initialData?.returns_in ?? 0,
        returns_total: initialData?.returns_total ?? 0,
        deep_returns: initialData?.deep_returns ?? 0,
        return_winners: initialData?.return_winners ?? 0,
        return_unforced_errors: initialData?.return_unforced_errors ?? 0,
        breaks_won: initialData?.breaks_won ?? 0,
        break_points_won: initialData?.break_points_won ?? 0,
        break_points_total: initialData?.break_points_total ?? 0,
        // Rally Stats
        avg_rally_length: initialData?.avg_rally_length ?? 0,
        long_rallies_won: initialData?.long_rallies_won ?? 0,
        long_rallies_lost: initialData?.long_rallies_lost ?? 0,
        attacking_points_played: initialData?.attacking_points_played ?? 0,
        attacking_points_won: initialData?.attacking_points_won ?? 0,
        defensive_points_played: initialData?.defensive_points_played ?? 0,
        defensive_points_won: initialData?.defensive_points_won ?? 0,
        // Groundstrokes
        fh_winners: initialData?.fh_winners ?? 0,
        fh_unforced_errors: initialData?.fh_unforced_errors ?? 0,
        fh_forced_errors_drawn: initialData?.fh_forced_errors_drawn ?? 0,
        bh_winners: initialData?.bh_winners ?? 0,
        bh_unforced_errors: initialData?.bh_unforced_errors ?? 0,
        bh_forced_errors_drawn: initialData?.bh_forced_errors_drawn ?? 0,
        // Net Play
        net_approaches: initialData?.net_approaches ?? 0,
        net_points_won: initialData?.net_points_won ?? 0,
        volley_winners: initialData?.volley_winners ?? 0,
        volley_errors: initialData?.volley_errors ?? 0,
        smash_winners: initialData?.smash_winners ?? 0,
        smash_errors: initialData?.smash_errors ?? 0,
    });

    const handleChange = (field: keyof typeof formData, value: string) => {
        const numValue = value === '' ? 0 : parseFloat(value);
        setFormData(prev => ({ ...prev, [field]: numValue }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!matchPlayerId) {
            console.error('Match Player ID is required');
            return;
        }
        try {
            await updateMutation.mutateAsync({ setId, matchPlayerId, data: formData });
            onSuccess?.();
        } catch (error) {
            console.error('Failed to update technical stats:', error);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            {/* Serve Stats */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">{tr('Serve Performance')}</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label={tr('Aces')} value={formData.aces} onChange={(v) => handleChange('aces', v)} />
                    <StatNumberField label={tr('Double Faults')} value={formData.double_faults} onChange={(v) => handleChange('double_faults', v)} />
                    <StatNumberField label={tr('1st Serve In')} value={formData.first_serve_in} onChange={(v) => handleChange('first_serve_in', v)} />
                    <StatNumberField label={tr('1st Serve Total')} value={formData.first_serve_total} onChange={(v) => handleChange('first_serve_total', v)} />
                    <StatNumberField label={tr('1st Serve Points Won')} value={formData.first_serve_points_won} onChange={(v) => handleChange('first_serve_points_won', v)} />
                    <StatNumberField label={tr('2nd Serve In')} value={formData.second_serve_in} onChange={(v) => handleChange('second_serve_in', v)} />
                    <StatNumberField label={tr('2nd Serve Total')} value={formData.second_serve_total} onChange={(v) => handleChange('second_serve_total', v)} />
                    <StatNumberField label={tr('2nd Serve Points Won')} value={formData.second_serve_points_won} onChange={(v) => handleChange('second_serve_points_won', v)} />
                    <StatNumberField label={tr('Serve +1 Points Won')} value={formData.serve_plus1_points_won} onChange={(v) => handleChange('serve_plus1_points_won', v)} />
                </div>
            </div>

            {/* Return Stats */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">{tr('Return Performance')}</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label={tr('Returns In')} value={formData.returns_in} onChange={(v) => handleChange('returns_in', v)} />
                    <StatNumberField label={tr('Returns Total')} value={formData.returns_total} onChange={(v) => handleChange('returns_total', v)} />
                    <StatNumberField label={tr('Deep Returns')} value={formData.deep_returns} onChange={(v) => handleChange('deep_returns', v)} />
                    <StatNumberField label={tr('Return Winners')} value={formData.return_winners} onChange={(v) => handleChange('return_winners', v)} />
                    <StatNumberField label={tr('Return UE')} value={formData.return_unforced_errors} onChange={(v) => handleChange('return_unforced_errors', v)} />
                    <StatNumberField label={tr('Breaks Won')} value={formData.breaks_won} onChange={(v) => handleChange('breaks_won', v)} />
                    <StatNumberField label={tr('Break Points Won')} value={formData.break_points_won} onChange={(v) => handleChange('break_points_won', v)} />
                    <StatNumberField label={tr('Break Points Total')} value={formData.break_points_total} onChange={(v) => handleChange('break_points_total', v)} />
                </div>
            </div>

            {/* Groundstrokes */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">{tr('Groundstrokes')}</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label={tr('FH Winners')} value={formData.fh_winners} onChange={(v) => handleChange('fh_winners', v)} />
                    <StatNumberField label={tr('FH UE')} value={formData.fh_unforced_errors} onChange={(v) => handleChange('fh_unforced_errors', v)} />
                    <StatNumberField label={tr('FH Forced Errors Drawn')} value={formData.fh_forced_errors_drawn} onChange={(v) => handleChange('fh_forced_errors_drawn', v)} />
                    <StatNumberField label={tr('BH Winners')} value={formData.bh_winners} onChange={(v) => handleChange('bh_winners', v)} />
                    <StatNumberField label={tr('BH UE')} value={formData.bh_unforced_errors} onChange={(v) => handleChange('bh_unforced_errors', v)} />
                    <StatNumberField label={tr('BH Forced Errors Drawn')} value={formData.bh_forced_errors_drawn} onChange={(v) => handleChange('bh_forced_errors_drawn', v)} />
                </div>
            </div>

            {/* Rally Stats */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">{tr('Rally Statistics')}</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label={tr('Avg Rally Length')} step="0.1" value={formData.avg_rally_length} onChange={(v) => handleChange('avg_rally_length', v)} />
                    <StatNumberField label={tr('Long Rallies Won')} value={formData.long_rallies_won} onChange={(v) => handleChange('long_rallies_won', v)} />
                    <StatNumberField label={tr('Long Rallies Lost')} value={formData.long_rallies_lost} onChange={(v) => handleChange('long_rallies_lost', v)} />
                    <StatNumberField label={tr('Attacking Points Played')} value={formData.attacking_points_played} onChange={(v) => handleChange('attacking_points_played', v)} />
                    <StatNumberField label={tr('Attacking Points Won')} value={formData.attacking_points_won} onChange={(v) => handleChange('attacking_points_won', v)} />
                    <StatNumberField label={tr('Defensive Points Played')} value={formData.defensive_points_played} onChange={(v) => handleChange('defensive_points_played', v)} />
                    <StatNumberField label={tr('Defensive Points Won')} value={formData.defensive_points_won} onChange={(v) => handleChange('defensive_points_won', v)} />
                </div>
            </div>

            {/* Net Play */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">{tr('Net Play')}</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label={tr('Net Approaches')} value={formData.net_approaches} onChange={(v) => handleChange('net_approaches', v)} />
                    <StatNumberField label={tr('Net Points Won')} value={formData.net_points_won} onChange={(v) => handleChange('net_points_won', v)} />
                    <StatNumberField label={tr('Volley Winners')} value={formData.volley_winners} onChange={(v) => handleChange('volley_winners', v)} />
                    <StatNumberField label={tr('Volley Errors')} value={formData.volley_errors} onChange={(v) => handleChange('volley_errors', v)} />
                    <StatNumberField label={tr('Smash Winners')} value={formData.smash_winners} onChange={(v) => handleChange('smash_winners', v)} />
                    <StatNumberField label={tr('Smash Errors')} value={formData.smash_errors} onChange={(v) => handleChange('smash_errors', v)} />
                </div>
            </div>

            {/* Action Buttons */}
            <div className="flex justify-end space-x-3 pt-4 border-t">
                {onCancel && (
                    <Button type="button" variant="outline" onClick={onCancel}>
                        {tr('Cancel')}
                    </Button>
                )}
                <Button type="submit" disabled={updateMutation.isPending}>
                    {updateMutation.isPending ? tr('Saving...') : tr('Save Changes')}
                </Button>
            </div>

            {updateMutation.isError && (
                <div className="text-sm text-red-600">
                    {tr('Failed to update stats. Please try again.')}
                </div>
            )}
        </form>
    );
}
