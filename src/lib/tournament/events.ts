/** Ready-made events and labels for the organiser's forms. Pure data. */
import type { EventCategory, EventInput } from '../../services/tournamentService';
import { DEFAULT_DRAW_SETTINGS, DrawType, normalizeDrawSettings } from './draw';
import { DEFAULT_SCORING } from './scoring';

export const CATEGORY_LABEL: Record<EventCategory, string> = { open: 'Open', men: 'Men', women: 'Women', mixed: 'Mixed' };

export const DRAW_TYPES: { value: DrawType; label: string; hint: string }[] = [
    { value: 'round_robin', label: 'Round robin', hint: 'Everyone plays everyone. Best for up to 6 entries.' },
    { value: 'groups_knockout', label: 'Groups, then knockout', hint: 'Several matches each, then a bracket. Best for 6 to 32 entries.' },
    { value: 'knockout', label: 'Knockout', hint: 'Lose once and you are out. The fastest for big fields.' },
];

export const EVENT_PRESETS: { name: string; format: 'singles' | 'doubles'; category: EventCategory }[] = [
    { name: "Men's singles", format: 'singles', category: 'men' },
    { name: "Women's singles", format: 'singles', category: 'women' },
    { name: "Men's doubles", format: 'doubles', category: 'men' },
    { name: "Women's doubles", format: 'doubles', category: 'women' },
    { name: 'Mixed doubles', format: 'doubles', category: 'mixed' },
    { name: 'Open singles', format: 'singles', category: 'open' },
    { name: 'Open doubles', format: 'doubles', category: 'open' },
];

export function newEvent(preset: { name: string; format: 'singles' | 'doubles'; category: EventCategory }, position: number): EventInput {
    return {
        ...preset, position, draw_type: 'groups_knockout', settings: { ...DEFAULT_DRAW_SETTINGS }, scoring: { ...DEFAULT_SCORING },
        points_for_win: 1, slot_minutes: 30, max_entries: null, fee: null, eligibility: null,
    };
}

export function describeDraw(type: DrawType, raw: unknown): string {
    const s = normalizeDrawSettings(raw);
    if (type === 'round_robin') return s.legs === 2 ? 'Double round robin' : 'Round robin';
    if (type === 'knockout') return `Knockout${s.thirdPlace ? ' with 3rd-place match' : ''}`;
    return `${s.groups} groups, top ${s.qualifiers} to knockout`;
}
