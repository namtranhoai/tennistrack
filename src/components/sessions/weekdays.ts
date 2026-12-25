import { dateLocale } from '@/lib/i18n';

/** Monday first, in the chosen language. 1 January 2024 was a Monday. */
export const WEEKDAY_NAMES = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(dateLocale, { weekday: 'long' }));
