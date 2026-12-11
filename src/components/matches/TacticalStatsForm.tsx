import { useState } from 'react';
import { SetTacticalStatsRow } from '@/types/extended';
import StatNumberField from './StatNumberField';
import { Button } from '@/components/ui/button';
import { useUpdateSetTacticalStats } from '@/hooks/useSetStats';

interface TacticalStatsFormProps {
    setId: number;
    matchPlayerId: number;
    initialData?: SetTacticalStatsRow;
    onSuccess?: () => void;
    onCancel?: () => void;
}

export default function TacticalStatsForm({ setId, matchPlayerId, initialData, onSuccess, onCancel }: TacticalStatsFormProps) {
    const updateMutation = useUpdateSetTacticalStats();

    const [formData, setFormData] = useState({
        game_deuce_played: initialData?.game_deuce_played ?? 0,
        game_deuce_won: initialData?.game_deuce_won ?? 0,
        bp_saved: initialData?.bp_saved ?? 0,
        bp_faced: initialData?.bp_faced ?? 0,
        game_from_40_0_lost: initialData?.game_from_40_0_lost ?? 0,
        deep_shots: initialData?.deep_shots ?? 0,
        mid_court_shots: initialData?.mid_court_shots ?? 0,
        short_balls_given: initialData?.short_balls_given ?? 0,
        shots_to_opponent_bh: initialData?.shots_to_opponent_bh ?? 0,
        shots_to_opponent_fh: initialData?.shots_to_opponent_fh ?? 0,
    });

    const handleChange = (field: keyof typeof formData, value: string) => {
        const numValue = value === '' ? 0 : parseInt(value);
        setFormData(prev => ({ ...prev, [field]: numValue }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            await updateMutation.mutateAsync({ setId, matchPlayerId, data: formData });
            onSuccess?.();
        } catch (error) {
            console.error('Failed to update tactical stats:', error);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            {/* Deuce Games */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">Deuce Games</h4>
                <div className="grid grid-cols-2 gap-4">
                    <StatNumberField label="Deuce Games Played" value={formData.game_deuce_played} onChange={(v) => handleChange('game_deuce_played', v)} />
                    <StatNumberField label="Deuce Games Won" value={formData.game_deuce_won} onChange={(v) => handleChange('game_deuce_won', v)} />
                </div>
            </div>

            {/* Break Points */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">Break Points</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label="BP Saved" value={formData.bp_saved} onChange={(v) => handleChange('bp_saved', v)} />
                    <StatNumberField label="BP Faced" value={formData.bp_faced} onChange={(v) => handleChange('bp_faced', v)} />
                    <StatNumberField label="Games from 40-0 Lost" value={formData.game_from_40_0_lost} onChange={(v) => handleChange('game_from_40_0_lost', v)} />
                </div>
            </div>

            {/* Shot Placement */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">Shot Placement</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <StatNumberField label="Deep Shots" value={formData.deep_shots} onChange={(v) => handleChange('deep_shots', v)} />
                    <StatNumberField label="Mid Court Shots" value={formData.mid_court_shots} onChange={(v) => handleChange('mid_court_shots', v)} />
                    <StatNumberField label="Short Balls Given" value={formData.short_balls_given} onChange={(v) => handleChange('short_balls_given', v)} />
                </div>
            </div>

            {/* Target Direction */}
            <div className="space-y-4">
                <h4 className="font-semibold text-indigo-600">Target Direction</h4>
                <div className="grid grid-cols-2 gap-4">
                    <StatNumberField label="Shots to Opponent BH" value={formData.shots_to_opponent_bh} onChange={(v) => handleChange('shots_to_opponent_bh', v)} />
                    <StatNumberField label="Shots to Opponent FH" value={formData.shots_to_opponent_fh} onChange={(v) => handleChange('shots_to_opponent_fh', v)} />
                </div>
            </div>

            {/* Action Buttons */}
            <div className="flex justify-end space-x-3 pt-4 border-t">
                {onCancel && (
                    <Button type="button" variant="outline" onClick={onCancel}>
                        Cancel
                    </Button>
                )}
                <Button type="submit" disabled={updateMutation.isPending}>
                    {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
                </Button>
            </div>

            {updateMutation.isError && (
                <div className="text-sm text-red-600">
                    Failed to update tactical stats. Please try again.
                </div>
            )}
        </form>
    );
}
