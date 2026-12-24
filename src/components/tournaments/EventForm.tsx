import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { countMatches, describeScoring, DRAW_TYPES, normalizeDrawSettings, normalizeScoring, TournamentScoring } from '@/lib/tournament';
import type { EventCategory, EventInput } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

const selectClass = 'flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60';

/** Match length, games, no-ad, points: shared by the event form and the quick round robin page. */
export function ScoringFields({ scoring, onChange, pointsForWin, onPointsChange, disabled }: {
    scoring: TournamentScoring;
    onChange: (s: TournamentScoring) => void;
    pointsForWin: number;
    onPointsChange: (n: number) => void;
    disabled?: boolean;
}) {
    return (
        <>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Match length')}</span>
                <select disabled={disabled} value={scoring.setsToWin} onChange={e => onChange({ ...scoring, setsToWin: parseInt(e.target.value, 10) })} className={selectClass}>
                    <option value={1}>{tr('1 set')}</option>
                    <option value={2}>{tr('Best of 3 sets')}</option>
                </select>
            </label>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Games per set')}</span>
                <select
                    disabled={disabled}
                    value={scoring.games}
                    onChange={e => {
                        const g = parseInt(e.target.value, 10);
                        onChange({ ...scoring, games: g, tiebreakAt: g === 4 ? 3 : g });
                    }}
                    className={selectClass}
                >
                    <option value={6}>{tr('6 games (tiebreak 6-6)')}</option>
                    <option value={4}>{tr('4 games (tiebreak 3-3, Fast4)')}</option>
                    <option value={8}>{tr('8-game pro set (tiebreak 8-8)')}</option>
                </select>
            </label>
            <div className="flex flex-wrap items-center gap-4 md:col-span-2 text-sm">
                <label className="inline-flex items-center gap-2">
                    <input type="checkbox" disabled={disabled} checked={scoring.noAd} onChange={e => onChange({ ...scoring, noAd: e.target.checked })} />
                    {tr('No-ad (deciding point at deuce)')}
                </label>
                {scoring.setsToWin > 1 && (
                    <label className="inline-flex items-center gap-2">
                        <input type="checkbox" disabled={disabled} checked={scoring.matchTiebreak} onChange={e => onChange({ ...scoring, matchTiebreak: e.target.checked })} />
                        {tr('Match tiebreak to 10 instead of a 3rd set')}
                    </label>
                )}
                <label className="inline-flex items-center gap-2">
                    {tr('Points per win')}
                    <Input type="number" min={1} max={10} disabled={disabled} className="h-8 w-16" value={pointsForWin} onChange={e => onPointsChange(Math.min(10, Math.max(1, parseInt(e.target.value, 10) || 1)))} />
                </label>
            </div>
            <p className="text-xs text-muted-foreground md:col-span-2">{describeScoring(scoring)}.</p>
        </>
    );
}

/** Edits one event. Once its draw is made the format is locked; once a match is played the scoring is too. */
export default function EventForm({ value, onSave, onCancel, saveLabel = tr('Save event'), busy, error, drawn = false, played = false }: {
    value: EventInput;
    onSave: (v: EventInput) => void;
    onCancel: () => void;
    saveLabel?: string;
    busy?: boolean;
    error?: string | null;
    drawn?: boolean;
    played?: boolean;
}) {
    const [ev, setEv] = useState<EventInput>(value);
    const set = (patch: Partial<EventInput>) => setEv(prev => ({ ...prev, ...patch }));
    const settings = normalizeDrawSettings(ev.settings);
    const setSettings = (patch: Partial<typeof settings>) => set({ settings: { ...settings, ...patch } });
    const number = (v: string, min: number, max: number) => (v ? Math.min(max, Math.max(min, parseInt(v, 10) || min)) : null);
    const planned = ev.max_entries ? countMatches(ev.draw_type, ev.max_entries, settings) : 0;

    return (
        <form
            className="grid gap-4 md:grid-cols-2"
            data-testid="event-form"
            onSubmit={e => {
                e.preventDefault();
                if (ev.name.trim()) onSave({ ...ev, name: ev.name.trim(), fee: ev.fee?.trim() || null, eligibility: ev.eligibility?.trim() || null, settings: { ...settings } });
            }}
        >
            <label className="block space-y-1 md:col-span-2">
                <span className="text-sm font-medium">{tr('Event name')}</span>
                <Input required maxLength={100} value={ev.name} onChange={e => set({ name: e.target.value })} />
            </label>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Singles or doubles')}</span>
                <select disabled={drawn} className={selectClass} value={ev.format} onChange={e => set({ format: e.target.value as EventInput['format'] })}>
                    <option value="singles">{tr('Singles')}</option>
                    <option value="doubles">{tr('Doubles')}</option>
                </select>
            </label>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Who can enter')}</span>
                <select className={selectClass} value={ev.category} onChange={e => set({ category: e.target.value as EventCategory })}>
                    <option value="open">{tr('Everyone')}</option>
                    <option value="men">{tr('Men')}</option>
                    <option value="women">{tr('Women')}</option>
                    <option value="mixed">{tr('Mixed pairs')}</option>
                </select>
            </label>

            <fieldset className="space-y-2 md:col-span-2" disabled={drawn}>
                <legend className="text-sm font-medium">{tr('Format')}</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                    {DRAW_TYPES.map(d => (
                        <button
                            key={d.value}
                            type="button"
                            aria-pressed={ev.draw_type === d.value}
                            onClick={() => set({ draw_type: d.value })}
                            className={cn(
                                'rounded-lg border p-3 text-left transition-colors disabled:opacity-60',
                                ev.draw_type === d.value ? 'border-[#132d24] bg-[#132d24]/5 ring-1 ring-[#132d24]' : 'bg-white hover:bg-gray-50'
                            )}
                        >
                            <span className="block text-sm font-semibold">{d.label}</span>
                            <span className="block text-xs text-muted-foreground">{d.hint}</span>
                        </button>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    {ev.draw_type === 'groups_knockout' && (
                        <>
                            <label className="inline-flex items-center gap-2">{tr('Groups')}
                                <Input type="number" min={2} max={32} className="h-9 w-16" value={settings.groups} onChange={e => setSettings({ groups: number(e.target.value, 2, 32) ?? 2 })} />
                            </label>
                            <label className="inline-flex items-center gap-2">{tr('Through from each group')}
                                <Input type="number" min={1} max={8} className="h-9 w-16" value={settings.qualifiers} onChange={e => setSettings({ qualifiers: number(e.target.value, 1, 8) ?? 1 })} />
                            </label>
                        </>
                    )}
                    {ev.draw_type !== 'knockout' && (
                        <label className="inline-flex items-center gap-2">
                            <input type="checkbox" checked={settings.legs === 2} onChange={e => setSettings({ legs: e.target.checked ? 2 : 1 })} /> {tr('Meet twice')}
                        </label>
                    )}
                    {ev.draw_type !== 'round_robin' && (
                        <label className="inline-flex items-center gap-2">
                            <input type="checkbox" checked={settings.thirdPlace} onChange={e => setSettings({ thirdPlace: e.target.checked })} /> {tr('3rd-place match')}
                        </label>
                    )}
                </div>
                {drawn && <p className="text-xs text-muted-foreground">{tr('Remove the draw to change the format.')}</p>}
            </fieldset>

            <ScoringFields
                scoring={normalizeScoring(ev.scoring)}
                onChange={scoring => set({ scoring })}
                pointsForWin={ev.points_for_win}
                onPointsChange={points_for_win => set({ points_for_win })}
                disabled={played}
            />

            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Places')} <span className="font-normal text-muted-foreground">{tr('(empty = no limit)')}</span></span>
                <Input type="number" min={2} max={256} value={ev.max_entries ?? ''} onChange={e => set({ max_entries: e.target.value ? parseInt(e.target.value, 10) || null : null })} placeholder={ev.format === 'singles' ? tr('e.g. 16 players') : tr('e.g. 8 pairs')} />
            </label>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Minutes per match')}</span>
                <Input type="number" min={5} max={240} value={ev.slot_minutes} onChange={e => set({ slot_minutes: parseInt(e.target.value, 10) || 0 })} />
            </label>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Entry fee')} <span className="font-normal text-muted-foreground">{tr('(shown when registering)')}</span></span>
                <Input maxLength={100} value={ev.fee ?? ''} onChange={e => set({ fee: e.target.value })} placeholder={tr('$20 per pair')} />
            </label>
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Conditions')}</span>
                <Input maxLength={300} value={ev.eligibility ?? ''} onChange={e => set({ eligibility: e.target.value })} placeholder={tr('NTRP 3.5 to 4.0')} />
            </label>
            {planned > 0 && <p className="text-xs text-muted-foreground md:col-span-2">{tr('A full field is {planned} matches, about {replace} hours on one court.', { planned, replace: ((planned * ev.slot_minutes) / 60).toFixed(1).replace('.0', '') })}</p>}

            {error && <p className="text-sm text-red-700 md:col-span-2">{error}</p>}
            <div className="flex justify-end gap-2 md:col-span-2">
                <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>{tr('Cancel')}</Button>
                <Button type="submit" disabled={busy || !ev.name.trim()}>{busy ? tr('Saving…') : saveLabel}</Button>
            </div>
        </form>
    );
}
