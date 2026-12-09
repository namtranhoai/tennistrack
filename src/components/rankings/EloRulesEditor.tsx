import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DEFAULT_ELO_RULES, EloRules } from '@/lib/elo';
import { useSaveEloRules } from '@/hooks/useRatings';

interface Field {
    label: string;
    help?: string;
    get: (r: EloRules) => number;
    set: (r: EloRules, v: number) => EloRules;
    step?: number;
}

const fields: Field[] = [
    { label: 'Starting rating', get: r => r.initialRating, set: (r, v) => ({ ...r, initialRating: v }) },
    { label: 'Guest opponent rating', help: 'Used for opponents typed as a name', get: r => r.guestRating, set: (r, v) => ({ ...r, guestRating: v }) },
    { label: 'K (new players)', get: r => r.kFactors[0], set: (r, v) => ({ ...r, kFactors: [v, r.kFactors[1], r.kFactors[2]] }) },
    { label: 'K (intermediate)', get: r => r.kFactors[1], set: (r, v) => ({ ...r, kFactors: [r.kFactors[0], v, r.kFactors[2]] }) },
    { label: 'K (established)', get: r => r.kFactors[2], set: (r, v) => ({ ...r, kFactors: [r.kFactors[0], r.kFactors[1], v] }) },
    { label: 'New player until N matches', get: r => r.kThresholds[0], set: (r, v) => ({ ...r, kThresholds: [v, r.kThresholds[1]] }) },
    { label: 'Intermediate until N matches', get: r => r.kThresholds[1], set: (r, v) => ({ ...r, kThresholds: [r.kThresholds[0], v] }) },
    { label: 'High Elo threshold', get: r => r.highEloThreshold, set: (r, v) => ({ ...r, highEloThreshold: v }) },
    { label: 'High Elo gain multiplier', step: 0.05, get: r => r.highEloGainFactor, set: (r, v) => ({ ...r, highEloGainFactor: v }) },
    { label: 'Loser loses (share)', help: '0.4 = loser loses 40% of a normal Elo loss', step: 0.05, get: r => r.loserLossFactor, set: (r, v) => ({ ...r, loserLossFactor: v }) },
    { label: 'Doubles multiplier', step: 0.05, get: r => r.doublesFactor, set: (r, v) => ({ ...r, doublesFactor: v }) },
    { label: 'New pair bonus', step: 0.05, get: r => r.newPairBonus, set: (r, v) => ({ ...r, newPairBonus: v }) },
    { label: 'Decay after (days inactive)', get: r => r.decayAfterDays, set: (r, v) => ({ ...r, decayAfterDays: v }) },
    { label: 'Decay % per week', step: 0.1, get: r => r.decayPercentPerWeek, set: (r, v) => ({ ...r, decayPercentPerWeek: v }) },
    { label: 'Rating floor', get: r => r.ratingFloor, set: (r, v) => ({ ...r, ratingFloor: v }) },
    { label: 'Gold = top %', get: r => r.goldTopPercent, set: (r, v) => ({ ...r, goldTopPercent: v }) },
    { label: 'Silver = top %', help: 'Cumulative, e.g. 60 = ranks 21–60%', get: r => r.silverTopPercent, set: (r, v) => ({ ...r, silverTopPercent: v }) },
];

export function EloRulesEditor({ rules, onDone }: { rules: EloRules; onDone?: () => void }) {
    const [draft, setDraft] = useState<EloRules>(rules);
    const save = useSaveEloRules();

    useEffect(() => setDraft(rules), [rules]);

    return (
        <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {fields.map(f => (
                    <div key={f.label} className="space-y-1">
                        <label className="text-xs font-medium text-gray-700">{f.label}</label>
                        <Input
                            type="number"
                            step={f.step ?? 1}
                            value={f.get(draft)}
                            onChange={e => {
                                const v = parseFloat(e.target.value);
                                if (Number.isFinite(v)) setDraft(d => f.set(d, v));
                            }}
                        />
                        {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
                    </div>
                ))}
                <label className="flex items-center gap-2 text-sm">
                    <input
                        type="checkbox"
                        checked={draft.decayEnabled}
                        onChange={e => setDraft(d => ({ ...d, decayEnabled: e.target.checked }))}
                    />
                    Inactivity decay enabled
                </label>
            </div>

            {save.isError && (
                <p className="text-sm text-red-600">
                    Could not save: {(save.error as any)?.message || 'unknown error'}. Has the Elo migration been applied?
                </p>
            )}

            <div className="flex flex-wrap gap-2 justify-end">
                <Button variant="ghost" onClick={() => setDraft(DEFAULT_ELO_RULES)}>Reset to defaults</Button>
                <Button
                    onClick={() => save.mutate(draft, { onSuccess: () => onDone?.() })}
                    disabled={save.isPending}
                >
                    {save.isPending ? 'Saving & recalculating…' : 'Save & recalculate'}
                </Button>
            </div>
        </div>
    );
}
