import { dateLocale } from '@/lib/i18n';
import { parseLocalDate, toLocalInput } from '@/lib/utils';

export const today = () => toLocalInput(new Date().toISOString()).slice(0, 10);

export const dayText = (date: string) => parseLocalDate(date).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' });
