/** Amounts are whole cents everywhere; these turn them into text and back. */
import { language } from './i18n';

const format = new Intl.NumberFormat(language === 'vi' ? 'vi-VN' : 'en-CA', { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol' });

export const formatMoney = (cents: number): string => format.format(cents / 100);

/** What someone typed ("12", "12.50", "12,5", "1,250.00") as cents; null when it is not clearly an amount above zero. */
export function parseAmount(text: string): number | null {
    let s = text.replace(/[\s$]/g, '');
    if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, '');
    if (!/^\d{1,8}([.,]\d{1,2})?$/.test(s)) return null;
    return Math.round(Number(s.replace(',', '.')) * 100) || null;
}

/** For an input field: "12.50". */
export const amountInput = (cents: number): string => (cents / 100).toFixed(2);
