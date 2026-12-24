/** Ready-made events and labels for the organiser's forms. Pure data. */
import { tr } from '../i18n';
import type { EventCategory, EventInput } from '../../services/tournamentService';
import { DEFAULT_DRAW_SETTINGS, DrawType, normalizeDrawSettings } from './draw';
import { DEFAULT_SCORING } from './scoring';

export const CATEGORY_LABEL: Record<EventCategory, string> = { open: tr('Open##category'), men: tr('Men'), women: tr('Women'), mixed: tr('Mixed') };

export const DRAW_TYPES: { value: DrawType; label: string; hint: string }[] = [
    { value: 'round_robin', label: tr('Round robin'), hint: tr('Everyone plays everyone. Best for up to 6 entries.') },
    { value: 'groups_knockout', label: tr('Groups, then knockout'), hint: tr('Several matches each, then a bracket. Best for 6 to 32 entries.') },
    { value: 'knockout', label: tr('Knockout'), hint: tr('Lose once and you are out. The fastest for big fields.') },
];

export const EVENT_PRESETS: { name: string; format: 'singles' | 'doubles'; category: EventCategory }[] = [
    { name: tr('Men\'s singles'), format: 'singles', category: 'men' },
    { name: tr('Women\'s singles'), format: 'singles', category: 'women' },
    { name: tr('Men\'s doubles'), format: 'doubles', category: 'men' },
    { name: tr('Women\'s doubles'), format: 'doubles', category: 'women' },
    { name: tr('Mixed doubles'), format: 'doubles', category: 'mixed' },
    { name: tr('Open singles'), format: 'singles', category: 'open' },
    { name: tr('Open doubles'), format: 'doubles', category: 'open' },
];

export function newEvent(preset: { name: string; format: 'singles' | 'doubles'; category: EventCategory }, position: number): EventInput {
    return {
        ...preset, position, draw_type: 'groups_knockout', settings: { ...DEFAULT_DRAW_SETTINGS }, scoring: { ...DEFAULT_SCORING },
        points_for_win: 1, slot_minutes: 30, max_entries: null, fee: null, eligibility: null,
    };
}

export function describeDraw(type: DrawType, raw: unknown): string {
    const s = normalizeDrawSettings(raw);
    if (type === 'round_robin') return s.legs === 2 ? tr('Double round robin') : tr('Round robin');
    if (type === 'knockout') return tr('Knockout{x}', { x: s.thirdPlace ? tr(' with 3rd-place match') : '' });
    return tr('{groups} groups, top {qualifiers} to knockout', { groups: s.groups, qualifiers: s.qualifiers });
}
